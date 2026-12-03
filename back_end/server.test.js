const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const {
  buildMessages,
  isValidApiKey,
  formatUpstreamError,
  handleHealth,
  handleModels,
  handleChat,
} = require('./server');

function createMockReq({ body = {}, headers = {} } = {}) {
  const lowerHeaders = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
  );
  return {
    body,
    get(name) {
      return lowerHeaders[name.toLowerCase()];
    },
  };
}

function createMockRes() {
  return {
    statusCode: 200,
    payload: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.payload = data;
      return this;
    },
  };
}

const originalAxiosPost = axios.post;
const originalGrokKey = process.env.GROK_API_KEY;

afterEach(() => {
  axios.post = originalAxiosPost;
  if (originalGrokKey === undefined) {
    delete process.env.GROK_API_KEY;
  } else {
    process.env.GROK_API_KEY = originalGrokKey;
  }
});

describe('isValidApiKey', () => {
  it('rejects empty, non-string, and placeholder keys', () => {
    assert.equal(isValidApiKey(undefined), false);
    assert.equal(isValidApiKey(''), false);
    assert.equal(isValidApiKey('   '), false);
    assert.equal(isValidApiKey('your_grok_api_key_here'), false);
    assert.equal(isValidApiKey('your_xai_api_key_here'), false);
  });

  it('accepts a real-looking key', () => {
    assert.equal(isValidApiKey('xai-1234567890abcdef'), true);
  });
});

describe('buildMessages', () => {
  it('prepends system prompt and avoids duplicating the latest user message', () => {
    const messages = buildMessages({
      message: 'Bonjour Grok',
      conversationHistory: [
        { role: 'assistant', content: 'Salut !' },
        { role: 'user', content: 'Bonjour Grok' },
      ],
    });

    assert.equal(messages.length, 3);
    assert.equal(messages[0].role, 'system');
    assert.deepEqual(messages[1], { role: 'assistant', content: 'Salut !' });
    assert.deepEqual(messages[2], { role: 'user', content: 'Bonjour Grok' });
  });

  it('filters invalid roles and empty contents and appends user message once', () => {
    const messages = buildMessages({
      message: 'Quelle heure est-il ?',
      systemPrompt: 'Sois concis.',
      conversationHistory: [
        { role: 'system', content: 'ignore me' },
        { role: 'user', content: '   ' },
        { role: 'user', content: 'Salut' },
        { role: 'assistant', content: 'Bonjour !' },
      ],
    });

    assert.deepEqual(messages, [
      { role: 'system', content: 'Sois concis.' },
      { role: 'user', content: 'Salut' },
      { role: 'assistant', content: 'Bonjour !' },
      { role: 'user', content: 'Quelle heure est-il ?' },
    ]);
  });
});

describe('formatUpstreamError', () => {
  it('maps 401 and 429 cleanly', () => {
    const authErr = formatUpstreamError({
      response: { status: 401, data: { error: { message: 'Invalid API key' } } },
    });
    assert.equal(authErr.status, 401);
    assert.match(authErr.body.error, /invalide/i);

    const rateErr = formatUpstreamError({
      response: { status: 429, data: { error: 'Too many requests' } },
    });
    assert.equal(rateErr.status, 429);
    assert.match(rateErr.body.error, /quota|Limite/i);
  });
});

describe('Route handlers', () => {
  it('handleHealth reports configuration status', () => {
    process.env.GROK_API_KEY = 'your_grok_api_key_here';
    const res = createMockRes();
    handleHealth(createMockReq(), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.payload.status, 'ok');
    assert.equal(res.payload.configured, false);
  });

  it('handleModels returns fallback models when unconfigured', async () => {
    process.env.GROK_API_KEY = 'your_grok_api_key_here';
    const res = createMockRes();
    await handleModels(createMockReq(), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.payload.source, 'fallback');
    assert.ok(res.payload.models.length > 0);
  });

  it('handleChat validates empty messages and missing key', async () => {
    const emptyRes = createMockRes();
    await handleChat(createMockReq({ body: { message: '   ' } }), emptyRes);
    assert.equal(emptyRes.statusCode, 400);

    process.env.GROK_API_KEY = 'your_grok_api_key_here';
    const missingKeyRes = createMockRes();
    await handleChat(createMockReq({ body: { message: 'Bonjour' } }), missingKeyRes);
    assert.equal(missingKeyRes.statusCode, 503);
  });

  it('handleChat sends non-duplicated messages to xAI and returns reply', async () => {
    process.env.GROK_API_KEY = 'xai-test-key';
    let capturedBody = null;
    axios.post = async (_url, body) => {
      capturedBody = body;
      return {
        data: {
          model: 'grok-4.3',
          choices: [{ message: { content: 'Salut depuis Grok !' } }],
          usage: { total_tokens: 42 },
        },
      };
    };

    const res = createMockRes();
    await handleChat(
      createMockReq({
        body: {
          message: 'Bonjour',
          model: 'grok-4.3',
          conversationHistory: [{ role: 'user', content: 'Bonjour' }],
        },
      }),
      res
    );

    assert.equal(res.statusCode, 200);
    assert.equal(res.payload.message, 'Salut depuis Grok !');
    assert.equal(res.payload.role, 'assistant');
    assert.equal(capturedBody.model, 'grok-4.3');
    assert.equal(
      capturedBody.messages.filter((m) => m.role === 'user').length,
      1
    );
  });
});
