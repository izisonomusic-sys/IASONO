const EROQ_BASE = 'https://eroq.ai/v1';

function eroqHeaders() {
  if (!process.env.EROQ_API_KEY) {
    throw Object.assign(new Error('eroq_api_key_missing'), { status: 503, code: 'eroq_api_key_missing' });
  }
  return {
    Authorization: `Bearer ${process.env.EROQ_API_KEY}`,
    'Content-Type': 'application/json',
    Accept: 'application/json'
  };
}

export async function eroqRequest(path, options = {}) {
  const response = await fetch(`${EROQ_BASE}${path}`, {
    ...options,
    headers: { ...eroqHeaders(), ...(options.headers || {}) }
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = { message: raw }; }
  if (!response.ok) {
    const error = new Error(data?.error?.message || data?.message || `Eroq HTTP ${response.status}`);
    error.status = response.status === 401 ? 503 : response.status;
    error.code = response.status === 401 || /unknown or has been revoked|invalid api key/i.test(error.message) ? 'eroq_api_key_invalid' : (data?.error?.code || data?.code || 'eroq_request_failed');
    if (error.code === 'eroq_api_key_invalid') error.message = 'eroq_api_key_invalid';
    error.payload = { status: response.status, code: error.code };
    throw error;
  }
  return data;
}

export async function startEroqSong({ lyrics, genre, mood, language, voice, duration, title, instrumental = false }) {
  const seconds = Math.min(240, Math.max(30, Math.round(Number(duration || 60) / 30) * 30));
  const languageNames = { fr:'French', en:'English', ee:'Ewe (Eʋegbe)', mina:'Mina (Gen)', kbp:'Kabye', tem:'Tem', ife:'Ifè', nawdm:'Nawdm', bass:'Bassar', kon:'Konkomba', ha:'Hausa', yo:'Yoruba', tw:'Twi', ja:'Japanese', ko:'Korean', pt:'Portuguese', es:'Spanish', de:'German', it:'Italian', ru:'Russian', zh:'Chinese' };
  const languageName = languageNames[language] || language;
  const singer = voice === 'male' ? 'male vocals' : 'female vocals';
  const style = [
    instrumental ? 'instrumental music, no vocals' : `${languageName} language, sing every lyric in ${languageName}`,
    instrumental ? '' : singer,
    genre || 'Afrobeat',
    mood || 'uplifting',
    instrumental ? '' : 'clear natural pronunciation, preserve the supplied lyrics exactly'
  ].filter(Boolean).join(', ').slice(0, 600);
  const result = await eroqRequest('/music/generations', {
    method: 'POST',
    body: JSON.stringify({
      model: 'eroq-music-one',
      style,
      ...(instrumental ? { instrumental: true } : { lyrics: String(lyrics || '').slice(0, 3000) }),
      title: String(title || 'IASONO music').slice(0, 80),
      seconds,
      n: 1
    })
  });
  const job = result?.jobs?.[0] || result?.data?.[0] || result;
  const id = String(job?.id || job?.generation_id || '');
  if (!id) {
    const error = new Error('eroq_generation_id_missing');
    error.status = 502;
    throw error;
  }
  return { id, status: job.status || result.status || 'queued', response: result, seconds };
}
