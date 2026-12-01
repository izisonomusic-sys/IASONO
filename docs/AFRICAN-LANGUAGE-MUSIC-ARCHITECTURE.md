# Architecture — African-language music generation

## Decision record

- Product scope: all African languages, added progressively.
- First language pilot: Ewe (ISO 639-3: ewe; internal UI code: ee).
- User journeys: (1) generate lyrics from an idea, (2) submit existing lyrics; both journeys support translation/adaptation.
- The interface language, idea language, lyrics language and vocal-rendering language are distinct fields.
- Never advertise a language as vocal-ready merely because translation is available.

## Current baseline and verified gap

The current music route is `izisono-server/routes/music.js`. It sends `lyrics || "[Verse]\\n" + prompt` to Mureka's lyrics-to-song endpoint. This can cause a French prompt to be sung even when the selected target language is Ewe. The lyrics route (`routes/lyrics.js`) currently returns static templates for French and English only. The language config advertises more languages, but its feature flags are not a reliable measure of actual vocal quality.

Mureka's published API FAQ currently lists Chinese, English, Japanese, Korean, Portuguese, Spanish, German, French, Italian and Russian for song generation. Ewe is not in that published list. Its lyrics-to-song endpoint requires a lyrics field (maximum 5,000 characters). Therefore, do not send Ewe lyrics to Mureka and label the result as supported without a validated audio test.

## Target architecture

```text
Web / Mobile UI
  |
  | idea + idea_language + lyrics_language + mode + style
  v
POST /api/lyrics/prepare (new orchestration endpoint)
  |
  +--> Input normalizer and language resolver
  |
  +--> Lyrics workflow
  |      |-- generate from idea
  |      |-- accept user lyrics
  |      |-- translate/adapt to target language
  |      |-- preserve names, intent, rhyme and song structure
  |      '-- linguistic QA + user preview/approval
  |
  +--> Language capability registry
  |      |-- translation_supported
  |      |-- lyrics_generation_supported
  |      |-- vocal_provider + vocal_model
  |      |-- status: experimental / beta / production
  |      '-- quality evidence + last validation date
  |
  v
POST /api/music/generate
  |
  +--> Instrumental? -> instrumental provider
  |
  '--> Vocal? -> provider router
          |-- native vocal provider when language is validated
          |-- alternative vocal provider for unsupported languages
          '--> otherwise return a clear unsupported-vocal response;
               offer instrumental output, never silently fall back
  |
  v
Existing jobs / tracks / polling / permanent audio storage
```

### Language fields (never overload one `language` property)

- `ui_language`: language of labels and interface.
- `idea_language`: language used to describe the desired song.
- `lyrics_language`: language in which lyrics must be written.
- `vocal_language`: language the singer must pronounce and sing.
- `source_language`: detected or explicitly selected language of submitted lyrics.

For backward compatibility, existing `language` requests should map to `lyrics_language` and `vocal_language` only when the client has not supplied the explicit fields.

## API changes

### 1. GET /api/language/music-capabilities

Return a registry, not a hard-coded claim that all interface languages can be sung.

Example:
```json
{
  "languages": [{
    "code": "ee",
    "name": "Ewe",
    "region": "Togo, Ghana, Benin",
    "translation": "beta",
    "lyrics_generation": "beta",
    "vocal": "experimental",
    "vocal_provider": null,
    "status": "pilot",
    "requires_human_review": true
  }]
}
```

### 2. POST /api/lyrics/prepare

Request fields:
- `mode`: `generate`, `translate`, or `adapt`.
- `idea`: optional, required for generate.
- `lyrics`: optional, required for translate/adapt.
- `source_language`: optional for supplied lyrics.
- `target_language`: required.
- `genre`, `mood`, `occasion`: optional context.

Response includes `draft_lyrics`, `source_language`, `target_language`, `qa_status`, `warnings`, and `requires_user_approval`. This endpoint must not debit music-generation credits. It must validate input length and rate-limit requests.

### 3. POST /api/music/generate

Accept `lyrics_language`, `vocal_language`, `lyrics_source` (`generated` or `user`), `lyrics_approved`, and the existing musical fields. For a vocal song, require approved lyrics. Reject a language/provider pair unless the capability registry says it is eligible for the selected quality tier. Preserve the existing credit debit/refund, job tracking, polling and storage behavior.

## Ewe pilot

1. Create an Ewe language pack and glossary with native-speaker contributors.
2. Establish orthography and tone-marking conventions before generating lyrics.
3. Build a curated test set: greetings, love, celebration, faith, family, tribute, encouragement and everyday storytelling.
4. Generate lyrics from French and English ideas; translate/adapt user-supplied French and Ewe lyrics.
5. Add a mandatory native-speaker review step for the pilot. Store corrections as reviewed examples only with contributor permission.
6. Test singing separately from translation. Evaluate intelligibility, pronunciation, tone, prosody, naturalness, lyric fidelity and musical fit.
7. Keep Ewe vocal status `experimental` until independent native-speaker evaluations meet the release threshold. If no vocal engine passes, offer Ewe lyrics plus instrumental accompaniment and state clearly that Ewe singing is not yet available.

## Provider adapter contract

Implement providers behind a common server-only adapter:
- `capabilities()`
- `generateSong({ lyrics, vocalLanguage, style, duration, voice })`
- `generateInstrumental({ prompt, style, duration })`
- `queryTask(taskId)`
- `normalizeError(error)`

Keep API keys in Render environment variables only. Never expose provider credentials to the browser. Provider selection must be deterministic from the capability registry and must be logged with provider/model/language, without logging secrets or unnecessary lyric content.

## Data model proposal (migration only after review)

Add a `language_capabilities` table:
- `code` text primary key
- `name` text not null
- `region` text[]
- `translation_status` text
- `lyrics_status` text
- `vocal_status` text
- `vocal_provider` text nullable
- `vocal_model` text nullable
- `quality_tier` text
- `requires_human_review` boolean not null default true
- `evidence` jsonb not null default '{}'
- `updated_at` timestamptz not null default now()

Enable RLS. Do not grant public writes. Expose read-only capability data through a server endpoint or a carefully scoped read policy. Keep reviewed Ewe corpus and contributor consent metadata separate from public capability data.

Add nullable fields to `tracks` and `generation_jobs` only after inspecting current schema:
`idea_language`, `lyrics_language`, `vocal_language`, `lyrics_source`, `lyrics_qa_status`, `vocal_provider`, `vocal_model`.
Use a migration with safe defaults; do not rewrite historical rows.

## Frontend changes

- Replace the single song-language selector with a distinct lyrics/vocal language selector (can be combined in UI when both are identical).
- Add two clear paths: “Generate lyrics from my idea” and “I already have lyrics”.
- Add source-language detection/selection and target-language selection for translation.
- Show generated/translated lyrics in an editable preview; require explicit approval before charging for music generation.
- Display capability labels: “Paroles disponibles”, “Voix expérimentale”, “Voix vérifiée”, or “Instrumental uniquement”.
- Do not show unsupported languages as vocal-ready. Keep UI translation separate from music-language availability.

## Rollout and acceptance gates

### Phase 0 — foundations
- Add language registry and provider adapter interfaces.
- Correct the prompt-as-lyrics fallback.
- Add unit tests for language-field mapping, validation, provider routing, credit refund and unsupported-language behavior.

### Phase 1 — Ewe lyrics
- Generate and translate Ewe lyrics with a language model configured server-side.
- Human review and editable preview.
- No claim of Ewe vocal support yet.

### Phase 2 — Ewe vocal experiments
- Benchmark candidate vocal providers using the curated Ewe test set.
- Compare blind native-speaker ratings; publish no “supported” claim until the threshold is met.
- Add retry/fallback only between providers validated for Ewe.

### Phase 3 — African-language expansion
- Add languages through a repeatable contribution and evaluation workflow.
- Prioritize by user demand, available native-speaker reviewers, text-model quality and vocal-provider evidence.
- Promote each language independently through experimental, beta and production states.

### Release acceptance
- A French idea with Ewe selected never becomes French lyrics by accident.
- User lyrics are preserved unless the user explicitly requests translation/adaptation.
- Translation availability never implies vocal availability.
- Unsupported vocal requests fail clearly before credit debit.
- Approved lyrics are visible before paid generation.
- Existing generation, polling, permanent audio storage, credits and payment flows continue to work.
- Automated tests cover both user journeys and all provider-routing outcomes.

## Configuration still required

Before implementing the live generation pipeline, choose and configure a server-side language-model provider for lyric generation/translation and a vocal-generation provider that can demonstrate Ewe pronunciation. No provider key or Ewe-capable vocal service is assumed by this design. Mureka remains available for its documented languages and for instrumentals, but must not be represented as Ewe-vocal capable based on the current published language list.

## References

- Mureka FAQ: https://platform.mureka.ai/docs/en/faq.html
- Mureka lyrics-to-song API: https://platform.mureka.ai/docs/api/operations/post-v1-song-generate.html
- Mureka changelog: https://platform.mureka.ai/docs/en/changelog.html
