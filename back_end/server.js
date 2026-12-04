const path = require('path');
const express = require('express');
const cors = require('cors');
const axios = require('axios');
const { createDetectiveRouter } = require('./detective');
// Charge toujours le .env situé à côté de server.js, peu importe d'où on lance node
require('dotenv').config({ path: path.join(__dirname, '.env') });

const app = express();
const PORT = process.env.PORT || 3000;

/**
 * Deux fournisseurs possibles, détectés selon le préfixe de la clé :
 *  - xai-...  -> xAI (Grok)      https://console.x.ai
 *  - gsk_...  -> Groq            https://console.groq.com
 */
const PROVIDERS = {
  xai: {
    name: 'xAI (Grok)',
    base: 'https://api.x.ai/v1',
    defaultModel: process.env.GROK_MODEL || 'grok-4',
    fallbackModels: [
      { id: 'grok-4', label: 'Grok 4' },
      { id: 'grok-3', label: 'Grok 3' },
      { id: 'grok-3-mini', label: 'Grok 3 Mini' },
    ],
    isChatModel: (id) =>
      id.startsWith('grok') &&
      !id.includes('imagine') &&
      !id.includes('voice') &&
      !id.includes('tts'),
    isCompatibleModel: (id) => id.startsWith('grok'),
  },
  groq: {
    name: 'Groq',
    base: 'https://api.groq.com/openai/v1',
    defaultModel: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
    fallbackModels: [
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B Versatile' },
      { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B Instant' },
    ],
    isChatModel: (id) =>
      !id.includes('whisper') &&
      !id.includes('tts') &&
      !id.includes('guard') &&
      !id.includes('playai'),
    isCompatibleModel: (id) => !id.startsWith('grok'),
  },
};

const DEFAULT_SYSTEM_PROMPT =
  'Tu es un assistant IA utile, clair et précis. Réponds dans la langue de l’utilisateur.';

app.use(cors());
app.use(express.json({ limit: '1mb' }));

/**
 * Vérifie qu'une clé est présente et n'est pas un placeholder.
 * @param {string | undefined} key
 * @returns {boolean}
 */
function isValidApiKey(key) {
  if (typeof key !== 'string') return false;
  const trimmed = key.trim();
  return (
    trimmed.length > 0 &&
    !trimmed.startsWith('your_') &&
    !trimmed.includes('your_grok_api_key_here') &&
    !trimmed.includes('your_xai_api_key_here')
  );
}

/**
 * Détermine le fournisseur à partir du préfixe de la clé.
 * @param {string} key
 * @returns {'xai' | 'groq'}
 */
function detectProvider(key) {
  return key.startsWith('gsk_') ? 'groq' : 'xai';
}

/**
 * Résout la clé API : l'en-tête saisi par l'utilisateur (paramètres Angular)
 * est prioritaire, sinon la clé du .env.
 * @param {import('express').Request} req
 * @returns {string | null}
 */
function resolveApiKey(req) {
  const headerKey = req.get('x-grok-api-key');
  if (isValidApiKey(headerKey)) return headerKey.trim();

  const envKey =
    process.env.GROK_API_KEY || process.env.XAI_API_KEY || process.env.GROQ_API_KEY;
  if (isValidApiKey(envKey)) return envKey.trim();

  return null;
}

/**
 * Construit le tableau de messages au format OpenAI sans dupliquer le dernier message utilisateur.
 */
function buildMessages({ message, conversationHistory, systemPrompt }) {
  const systemText =
    typeof systemPrompt === 'string' && systemPrompt.trim()
      ? systemPrompt.trim()
      : DEFAULT_SYSTEM_PROMPT;

  const sanitizedHistory = Array.isArray(conversationHistory)
    ? conversationHistory
        .filter(
          (item) =>
            item &&
            (item.role === 'user' || item.role === 'assistant') &&
            typeof item.content === 'string' &&
            item.content.trim().length > 0
        )
        .map((item) => ({ role: item.role, content: item.content.trim() }))
    : [];

  const trimmedMessage = message.trim();
  const lastMsg = sanitizedHistory[sanitizedHistory.length - 1];
  if (!lastMsg || lastMsg.role !== 'user' || lastMsg.content !== trimmedMessage) {
    sanitizedHistory.push({ role: 'user', content: trimmedMessage });
  }

  return [{ role: 'system', content: systemText }, ...sanitizedHistory];
}

/**
 * Prépare tout ce qu'il faut pour un appel de chat (clé, fournisseur, modèle, paramètres).
 * Retourne { error: { status, body } } si quelque chose manque.
 */
function prepareChatRequest(req) {
  const { message, conversationHistory, model, systemPrompt, temperature, maxTokens } =
    req.body || {};

  if (typeof message !== 'string' || message.trim().length === 0) {
    return { error: { status: 400, body: { error: 'Le message ne peut pas être vide.' } } };
  }

  const apiKey = resolveApiKey(req);
  if (!apiKey) {
    return {
      error: {
        status: 503,
        body: {
          error: 'Clé API manquante.',
          details:
            'Configurez GROK_API_KEY dans back_end/.env ou saisissez votre clé dans les paramètres.',
        },
      },
    };
  }

  const providerId = detectProvider(apiKey);
  const provider = PROVIDERS[providerId];

  // Si le front envoie un modèle d'un autre fournisseur (ex: "grok-beta" avec une clé Groq),
  // on le remplace par le modèle par défaut du bon fournisseur.
  const requestedModel = typeof model === 'string' ? model.trim() : '';
  const selectedModel =
    requestedModel && provider.isCompatibleModel(requestedModel)
      ? requestedModel
      : provider.defaultModel;

  const parsedTemp = Number.isFinite(Number(temperature))
    ? Math.min(2, Math.max(0, Number(temperature)))
    : 0.7;
  const parsedMaxTokens = Number.isFinite(Number(maxTokens))
    ? Math.min(4096, Math.max(1, Math.round(Number(maxTokens))))
    : 1024;

  return {
    apiKey,
    provider,
    url: `${provider.base}/chat/completions`,
    selectedModel,
    payload: {
      model: selectedModel,
      messages: buildMessages({ message, conversationHistory, systemPrompt }),
      max_tokens: parsedMaxTokens,
      temperature: parsedTemp,
    },
  };
}

/**
 * Transforme une erreur Axios du fournisseur en réponse propre pour Angular.
 */
function formatUpstreamError(error, providerName = 'Grok') {
  const status = error.response?.status;
  const upstreamData = error.response?.data;
  const rawMessage =
    upstreamData?.error?.message ||
    upstreamData?.error ||
    upstreamData?.message ||
    error.message ||
    'Unknown error';

  if (status === 401 || status === 403) {
    return {
      status,
      body: { error: `Clé API invalide ou refusée par ${providerName}.`, details: rawMessage },
    };
  }
  if (status === 429) {
    return {
      status: 429,
      body: {
        error: `Limite de requêtes ou quota ${providerName} atteint. Réessayez dans un instant.`,
        details: rawMessage,
      },
    };
  }
  if (status >= 400 && status < 500) {
    return {
      status,
      body: { error: `Requête refusée par l’API ${providerName} (${status}).`, details: rawMessage },
    };
  }

  return {
    status: 502,
    body: { error: `Impossible de contacter l’API ${providerName}.`, details: rawMessage },
  };
}

function handleHealth(req, res) {
  const envKey =
    process.env.GROK_API_KEY || process.env.XAI_API_KEY || process.env.GROQ_API_KEY;
  const configured = isValidApiKey(envKey);
  const provider = configured ? PROVIDERS[detectProvider(envKey.trim())] : null;

  res.json({
    status: 'ok',
    configured,
    provider: provider ? provider.name : null,
    defaultModel: provider ? provider.defaultModel : PROVIDERS.xai.defaultModel,
    message: configured
      ? `Serveur prêt et clé API configurée (${provider.name}).`
      : 'Serveur actif, mais GROK_API_KEY n’est pas encore configurée dans .env.',
  });
}

async function handleModels(req, res) {
  const apiKey = resolveApiKey(req);
  if (!apiKey) {
    return res.json({ models: PROVIDERS.xai.fallbackModels, source: 'fallback' });
  }

  const provider = PROVIDERS[detectProvider(apiKey)];

  try {
    const response = await axios.get(`${provider.base}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      timeout: 10000,
    });

    const remoteIds = Array.isArray(response.data?.data)
      ? response.data.data
          .map((m) => m?.id)
          .filter((id) => typeof id === 'string' && provider.isChatModel(id))
      : [];

    if (remoteIds.length === 0) {
      return res.json({ models: provider.fallbackModels, source: 'fallback' });
    }

    return res.json({
      models: remoteIds.map((id) => ({ id, label: id })),
      source: provider.name,
    });
  } catch (error) {
    console.warn(`Could not fetch ${provider.name} models, using fallback:`, error.message);
    return res.json({ models: provider.fallbackModels, source: 'fallback' });
  }
}

async function handleChat(req, res) {
  const prepared = prepareChatRequest(req);
  if (prepared.error) {
    return res.status(prepared.error.status).json(prepared.error.body);
  }
  const { apiKey, provider, url, selectedModel, payload } = prepared;

  try {
    const response = await axios.post(url, payload, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      timeout: 60000,
    });

    const aiMessage = response.data?.choices?.[0]?.message?.content;
    if (typeof aiMessage !== 'string') {
      return res.status(502).json({ error: `Réponse invalide reçue de l’API ${provider.name}.` });
    }

    return res.json({
      message: aiMessage,
      role: 'assistant',
      model: response.data?.model || selectedModel,
      usage: response.data?.usage || null,
    });
  } catch (error) {
    console.error(`Error calling ${provider.name} API:`, error.response?.data || error.message);
    const formatted = formatUpstreamError(error, provider.name);
    return res.status(formatted.status).json(formatted.body);
  }
}

/**
 * Appel de complétion générique pour le détective.
 * Retourne null si aucune clé n'est configurée (le détective bascule alors en mode hors-ligne).
 */
async function complete(req, messages, { temperature = 0.8, maxTokens = 400 } = {}) {
  const apiKey = resolveApiKey(req);
  if (!apiKey) return null;
  const provider = PROVIDERS[detectProvider(apiKey)];
  const requested = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
  const model = requested && provider.isCompatibleModel(requested) ? requested : provider.defaultModel;
  const response = await axios.post(
    `${provider.base}/chat/completions`,
    { model, messages, temperature, max_tokens: maxTokens },
    {
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      timeout: 30000,
    }
  );
  const content = response.data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error('Réponse invalide du fournisseur');
  return content;
}

app.use('/api/detective', createDetectiveRouter({ complete, isConfigured: (req) => !!resolveApiKey(req) }));
// Sert le front Angular compilé (ng build) s'il existe, sinon la page HTML de secours.
const angularDist = path.join(__dirname, '..', 'front_end', 'front_end', 'dist', 'front_end', 'browser');
const staticDir = require('fs').existsSync(path.join(angularDist, 'index.html'))
  ? angularDist
  : path.join(__dirname, '..', 'front_end');
app.use(express.static(staticDir));

app.get('/api/health', handleHealth);
app.get('/api/models', handleModels);
app.post('/api/chat', handleChat);

app.post('/api/chat/stream', async (req, res) => {
  const prepared = prepareChatRequest(req);
  if (prepared.error) {
    return res.status(prepared.error.status).json(prepared.error.body);
  }
  const { apiKey, provider, url, payload } = prepared;

  try {
    const upstream = await axios.post(
      url,
      { ...payload, stream: true },
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        responseType: 'stream',
        timeout: 60000,
      }
    );

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    let buffer = '';

    upstream.data.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') {
          res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
          continue;
        }
        try {
          const parsed = JSON.parse(data);
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            res.write(`data: ${JSON.stringify({ content: delta })}\n\n`);
          }
        } catch {
          // Ignore les trames partielles ou non-JSON
        }
      }
    });

    upstream.data.on('end', () => {
      res.end();
    });

    upstream.data.on('error', (streamErr) => {
      console.error(`Stream error from ${provider.name} API:`, streamErr.message);
      if (!res.writableEnded) {
        res.write(
          `data: ${JSON.stringify({ error: `Flux interrompu par l’API ${provider.name}.` })}\n\n`
        );
        res.end();
      }
    });

    req.on('close', () => {
      upstream.data.destroy();
    });
  } catch (error) {
    // Avec responseType 'stream', error.response.data est un flux : on le lit proprement
    let upstreamMessage = error.message;
    if (error.response?.data && typeof error.response.data.on === 'function') {
      try {
        const chunks = [];
        for await (const chunk of error.response.data) {
          chunks.push(chunk);
        }
        const raw = Buffer.concat(chunks).toString('utf8');
        try {
          const parsed = JSON.parse(raw);
          upstreamMessage = parsed?.error?.message || parsed?.error || raw;
        } catch {
          upstreamMessage = raw || upstreamMessage;
        }
      } catch {
        // on garde error.message
      }
    }
    console.error(`Error calling ${provider.name} API (stream):`, upstreamMessage);
    const formatted = formatUpstreamError(
      {
        response: { status: error.response?.status, data: { error: upstreamMessage } },
        message: upstreamMessage,
      },
      provider.name
    );
    return res.status(formatted.status).json(formatted.body);
  }
});

if (require.main === module) {
  app.listen(PORT, () => {
    const envKey =
      process.env.GROK_API_KEY || process.env.XAI_API_KEY || process.env.GROQ_API_KEY;
    const configured = isValidApiKey(envKey);
    console.log(`Server running on port ${PORT}`);
    console.log(`API key configured: ${configured}`);
    if (configured) {
      const providerId = detectProvider(envKey.trim());
      console.log(`Provider detected: ${PROVIDERS[providerId].name}`);
      console.log(`Default model: ${PROVIDERS[providerId].defaultModel}`);
    }
  });
}

module.exports = {
  app,
  buildMessages,
  isValidApiKey,
  detectProvider,
  formatUpstreamError,
  handleHealth,
  handleModels,
  handleChat,
  complete,
};