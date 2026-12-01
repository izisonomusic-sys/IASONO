import express from 'express';
import { requireUser } from '../supabase.js';

const router = express.Router();
const userHits = new Map();
function enforceLyricsRateLimit(userId) {
  const now = Date.now(), windowMs = 10 * 60 * 1000, max = 8;
  const recent = (userHits.get(userId) || []).filter(timestamp => now - timestamp < windowMs);
  if (recent.length >= max) throw Object.assign(new Error('lyrics_rate_limited'), { status: 429 });
  recent.push(now); userHits.set(userId, recent);
  if (userHits.size > 5000) for (const [id, timestamps] of userHits) if (!timestamps.some(timestamp => now - timestamp < windowMs)) userHits.delete(id);
}
const LANGUAGE_NAMES = {
  fr: 'français', en: 'anglais', ee: 'éwé (Eʋegbe)', mina: 'mina / gen',
  kbp: 'kabyè', tem: 'tem', ife: 'ifè', nawdm: 'nawdm', bass: 'bassar',
  kon: 'konkomba', ha: 'haoussa', yo: 'yoruba', tw: 'twi'
};

function getLlmConfig() {
  const useEroq = Boolean(process.env.EROQ_API_KEY && !process.env.LYRICS_API_KEY && !process.env.OPENAI_API_KEY);
  const apiKey = process.env.LYRICS_API_KEY || process.env.OPENAI_API_KEY || process.env.EROQ_API_KEY;
  if (!apiKey) throw Object.assign(new Error('lyrics_ai_not_configured'), { status: 503 });
  return {
    apiKey,
    baseUrl: (process.env.LYRICS_API_BASE_URL || (useEroq ? 'https://eroq.ai/v1' : 'https://api.openai.com/v1')).replace(/\/$/, ''),
    model: process.env.LYRICS_MODEL || (useEroq ? 'eroq-rp-mini' : 'gpt-4o-mini')
  };
}

async function askLyricsModel(messages, maxTokens = 1200) {
  const config = getLlmConfig();
  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: config.model, temperature: 0.7, max_tokens: maxTokens, messages }),
    signal: AbortSignal.timeout(45000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload?.error?.message || 'lyrics_ai_provider_error');
    error.status = response.status >= 500 ? 502 : 503;
    throw error;
  }
  const text = payload?.choices?.[0]?.message?.content?.trim();
  if (!text) throw Object.assign(new Error('lyrics_ai_empty_response'), { status: 502 });
  return text;
}

function cleanText(value, max = 5000) {
  return String(value || '').trim().slice(0, max);
}

router.get('/lyrics/capabilities', (_req, res) => {
  const configured = Boolean(process.env.LYRICS_API_KEY || process.env.OPENAI_API_KEY || process.env.EROQ_API_KEY);
  res.json({
    text_ai_configured: configured,
    prompt_generation: configured ? 'available' : 'configuration_required',
    lyrics_generation: configured ? 'available_with_language_review' : 'configuration_required',
    languages: Object.entries(LANGUAGE_NAMES).map(([code, name]) => ({
      code, name, lyrics_status: code === 'fr' || code === 'en' ? 'available' : 'experimental',
      requires_native_review: !['fr', 'en'].includes(code)
    }))
  });
});

// Turns a user's French story and character details into a reusable French music prompt.
router.post('/lyrics/prompt', async (req, res) => {
  try {
    const { user } = await requireUser(req);
    enforceLyricsRateLimit(user.id);
    const story = cleanText(req.body?.story || req.body?.idea, 3000);
    const narrator = cleanText(req.body?.narrator, 300);
    const characters = cleanText(req.body?.characters, 1000);
    const events = cleanText(req.body?.events, 1500);
    const message = cleanText(req.body?.message, 700);
    const occasion = cleanText(req.body?.occasion, 100);
    if (!story) return res.status(400).json({ error: 'story_required' });
    const prompt = await askLyricsModel([
      { role: 'system', content: 'Tu es le directeur artistique et scénariste musical d’IASONO. Transforme les informations fournies en un prompt musical clair, riche et exploitable par un moteur de composition. Réponds uniquement en français. Préserve fidèlement les noms, les relations, les événements et le message. N’invente aucun fait. Décris le narrateur, les personnages, le déroulement narratif, les émotions, le point de vue et l’évolution souhaitée. Ne rédige pas encore les paroles et ne choisis pas la langue chantée : celle-ci sera sélectionnée séparément par l’utilisateur. Longueur maximale : 180 mots.' },
      { role: 'user', content: JSON.stringify({ histoire: story, narrateur: narrator, personnages: characters, evenements: events, message, occasion }) }
    ], 700);
    res.json({ prompt, prompt_language: 'fr', story_language: 'fr', target_vocal_language: null });
  } catch (error) {
    const invalidEroqKey = Boolean(process.env.EROQ_API_KEY && !process.env.LYRICS_API_KEY && !process.env.OPENAI_API_KEY && /unknown or has been revoked|invalid api key/i.test(error.message || ''));
    const publicError = invalidEroqKey ? 'eroq_api_key_invalid' : (error.message || 'prompt_generation_failed');
    console.error('song prompt preparation failed:', publicError);
    res.status(invalidEroqKey ? 503 : (error.status || 500)).json({ error: publicError });
  }
});

// Generates or adapts lyrics in the selected singing language, independently of the idea language.
router.post(['/lyrics/prepare', '/lyrics/generate'], async (req, res) => {
  try {
    const { user } = await requireUser(req);
    enforceLyricsRateLimit(user.id);
    const prompt = cleanText(req.body?.prompt || req.body?.subject || req.body?.idea, 3000);
    const suppliedLyrics = cleanText(req.body?.lyrics, 5000);
    const target = cleanText(req.body?.target_language || req.body?.language || 'fr', 20);
    const targetName = LANGUAGE_NAMES[target];
    if (!targetName) return res.status(400).json({ error: 'unsupported_lyrics_language' });
    if (!prompt && !suppliedLyrics) return res.status(400).json({ error: 'prompt_or_lyrics_required' });
    const mode = suppliedLyrics ? (req.body?.mode === 'translate' ? 'translate' : 'adapt') : 'generate';
    const context = {
      prompt, supplied_lyrics: suppliedLyrics, occasion: cleanText(req.body?.occasion, 100),
      genre: cleanText(req.body?.genre || req.body?.style, 80),
      mood: cleanText(req.body?.mood, 80), voice: cleanText(req.body?.voice, 20)
    };
    const lyrics = await askLyricsModel([
      { role: 'system', content: `Tu es parolier multilingue pour IASONO. Écris des paroles destinées à être CHANTÉES en ${targetName} (code ${target}). L'utilisateur peut avoir écrit son idée en français : cela ne change jamais la langue cible. Conserve les noms propres, les relations, les événements et le sens de l'histoire. ${mode === 'generate' ? 'Crée des paroles originales structurées (couplets, refrain, éventuellement pont).' : 'Adapte/traduis les paroles fournies sans en perdre le sens ni les éléments importants.'} N'ajoute aucune phrase en français ou en anglais, sauf nom propre ou expression explicitement demandée. N'invente pas de traduction si tu ne maîtrises pas la langue : indique clairement dans une courte ligne [TRADUCTION À VÉRIFIER PAR UN LOCUTEUR NATIF] avant les paroles si nécessaire. Réponds uniquement avec les paroles, sans explication. Ne prétends pas garantir une prononciation parfaite.` },
      { role: 'user', content: JSON.stringify(context) }
    ], 1200);
    res.json({
      lyrics, lyrics_language: target, source_language: suppliedLyrics ? 'user_supplied' : 'fr',
      qa_status: ['fr', 'en'].includes(target) ? 'draft' : 'experimental',
      requires_native_review: !['fr', 'en'].includes(target),
      requires_user_approval: true,
      mode
    });
  } catch (error) {
    const invalidEroqKey = Boolean(process.env.EROQ_API_KEY && !process.env.LYRICS_API_KEY && !process.env.OPENAI_API_KEY && /unknown or has been revoked|invalid api key/i.test(error.message || ''));
    const publicError = invalidEroqKey ? 'eroq_api_key_invalid' : (error.message || 'lyrics_generation_failed');
    console.error('lyrics preparation failed:', publicError);
    res.status(invalidEroqKey ? 503 : (error.status || 500)).json({ error: publicError });
  }
});

export default router;
