import express from 'express';
import crypto from 'node:crypto';
import { requireUser, createAdminDb } from '../supabase.js';
import { eroqRequest, startEroqSong } from '../providers/eroq.js';

const router = express.Router();
const MUREKA_BASE = 'https://api.mureka.ai';
const TERMINAL = new Set(['succeeded','failed','timeouted','cancelled']);
// Provider status names must be normalized to the values allowed by tracks_status_check.
function normalizeTrackStatus(value, fallback='running') {
  const status=String(value||fallback).toLowerCase();
  if (['processing','in_progress','in-progress','started','working'].includes(status)) return 'running';
  if (['complete','completed','success','done'].includes(status)) return 'succeeded';
  if (['error','errored'].includes(status)) return 'failed';
  if (['queued','preparing','running','streaming','succeeded','failed','timeouted','cancelled'].includes(status)) return status;
  return fallback;
}
const GENERATION_COST = 2;
const MAX_ACTIVE_PER_USER = 2;
const MAX_DAILY_GENERATIONS = 12;
const IP_WINDOW_MS = 60_000;
const IP_MAX_GENERATIONS = 3;
const MUREKA_VOCAL_LANGUAGES = new Set(['fr','en','ja','ko','pt','es','de','it','ru','zh']);
const MUREKA_LANGUAGE_NAMES = { fr:'French', en:'English', ja:'Japanese', ko:'Korean', pt:'Portuguese', es:'Spanish', de:'German', it:'Italian', ru:'Russian', zh:'Chinese', ee:'Ewe', mina:'Mina (Gen)', kbp:'Kabye', tem:'Tem', ife:'Ife', nawdm:'Nawdm', bass:'Bassar', kon:'Konkomba', ha:'Hausa', yo:'Yoruba', tw:'Twi' };
const ipHits = new Map();

const titleFromPrompt=(prompt,occasion)=>{const first=String(prompt||'').trim().replace(/\s+/g,' ');return first?first.slice(0,48)+(first.length>48?'…':''):(occasion?`Chanson ${occasion}`:'Ma création izisono')};
function murekaHeaders(){if(!process.env.MUREKA_API_KEY)throw Object.assign(new Error('mureka_api_key_missing'),{status:500});return{Authorization:`Bearer ${process.env.MUREKA_API_KEY}`,'Content-Type':'application/json',Accept:'application/json'}}
async function mureka(path,options={}){const r=await fetch(`${MUREKA_BASE}${path}`,{...options,headers:{...murekaHeaders(),...(options.headers||{})}});const text=await r.text();let d;try{d=JSON.parse(text)}catch{d={raw:text}}if(!r.ok){const e=new Error(d?.error?.message||d?.message||`Mureka HTTP ${r.status}`);e.status=r.status;e.payload=d;throw e}return d}
function buildPrompt({prompt,genre,mood,language,voice,occasion,instrumental=false}){const vocalLanguage=MUREKA_LANGUAGE_NAMES[language]||language;return[genre,mood,instrumental?'instrumental':(voice==='male'?'male vocals':'female vocals'),instrumental?'':`Sing exclusively in ${vocalLanguage}`,occasion?`occasion: ${occasion}`:'',prompt].filter(Boolean).join(', ').slice(0,1024)}
async function startMurekaSong(track){const payload={model:process.env.MUREKA_MODEL||'auto',n:1,prompt:buildPrompt({prompt:track.prompt,genre:track.genre,mood:track.mood,language:track.language,voice:track.voice,occasion:track.occasion,instrumental:track.instrumental})};const response=track.instrumental?await mureka('/v1/instrumental/generate',{method:'POST',body:JSON.stringify(payload)}):await mureka('/v1/song/generate',{method:'POST',body:JSON.stringify({...payload,lyrics:String(track.lyrics||''),...(track.voice==='male'||track.voice==='female'?{gender:track.voice}:{}),stream:true})});const taskId=String(response.id||response.task_id||'');if(!taskId)throw new Error('mureka_task_id_missing');return{response,taskId,status:normalizeTrackStatus(response.status,'preparing')};}
function extractChoice(data){const c=data?.choices?.[0]||data?.choice||{};const audioUrl=c.audio_url||c.audioUrl||c.audio?.url||c.audio?.audio_url||c.url||null;const streamUrl=c.stream_url||c.streamUrl||c.audio?.stream_url||c.audio?.streamUrl||null;return{audioUrl:audioUrl||streamUrl||null,streamUrl,songId:String(c.id||c.song_id||c.songId||data?.song_id||'')}}
function clientIp(req){return String(req.headers['x-forwarded-for']||req.socket.remoteAddress||'unknown').split(',')[0].trim().slice(0,80)}
function enforceIpRateLimit(req){const now=Date.now(),ip=clientIp(req);const hits=(ipHits.get(ip)||[]).filter(t=>now-t<IP_WINDOW_MS);if(hits.length>=IP_MAX_GENERATIONS)throw Object.assign(new Error('generation_rate_limited'),{status:429,code:'generation_rate_limited'});hits.push(now);ipHits.set(ip,hits);if(ipHits.size>5000){for(const [k,v] of ipHits){if(!v.some(t=>now-t<IP_WINDOW_MS))ipHits.delete(k)}}}
async function getProfile(adminDb,user){const rows=await adminDb.select('profiles',`?id=eq.${encodeURIComponent(user.id)}&select=id,email,credits,display_name,created_at,updated_at`);if(rows?.[0])return rows[0];throw Object.assign(new Error('profile_not_found'),{status:404})}
async function rpc(name,args){return adminDbRpc(name,args)}
let adminDb;
function getAdmin(){return adminDb||(adminDb=createAdminDb())}
async function adminDbRpc(name,args){return getAdmin().rpc(name,args)}
async function saveAudioPermanently(trackId,userId,audioUrl){if(!audioUrl||!process.env.SUPABASE_SERVICE_ROLE_KEY)return audioUrl;try{return await getAdmin().storeRemoteAudio({trackId,userId,audioUrl})}catch(e){console.warn('audio storage fallback:',e.message);return audioUrl}}

async function switchEroqToMureka(track,job,reason){
  const db=getAdmin();
  if(track.provider!=='eroq')throw new Error('fallback_not_applicable');
  if(!process.env.MUREKA_API_KEY){
    await db.update('tracks',{status:'failed',failed_reason:'eroq_failed_mureka_key_missing',updated_at:new Date().toISOString()},`id=eq.${encodeURIComponent(track.id)}`,'id,status');
    await db.update('generation_jobs',{status:'failed',error:'eroq_failed_mureka_key_missing',response:{...(job.response||{}),fallback_attempted:true,fallback_reason:reason},updated_at:new Date().toISOString()},`id=eq.${encodeURIComponent(job.id)}`,'id,status');
    await rpc('refund_generation_credits',{p_user_id:track.user_id,p_amount:GENERATION_COST});
    return {...track,status:'failed',providerStatus:'failed',done:true};
  }
  if(job.response?.fallback_attempted)throw new Error('mureka_fallback_already_attempted');
  await db.update('generation_jobs',{provider:'mureka',status:'preparing',error:null,response:{...(job.response||{}),fallback_attempted:true,fallback_reason:String(reason||'eroq_unavailable').slice(0,300)},updated_at:new Date().toISOString()},`id=eq.${encodeURIComponent(job.id)}`,'id,status,provider');
  try{
    const started=await startMurekaSong(track);
    const patch={provider:'mureka',provider_task_id:started.taskId,status:started.status,failed_reason:null,updated_at:new Date().toISOString()};
    const updated=(await db.update('tracks',patch,`id=eq.${encodeURIComponent(track.id)}`,'*'))?.[0]||{...track,...patch};
    await db.update('generation_jobs',{provider:'mureka',provider_task_id:started.taskId,status:started.status,response:{...started.response,fallback_from:'eroq',fallback_reason:String(reason||'eroq_unavailable').slice(0,300),fallback_attempted:true},updated_at:new Date().toISOString()},`id=eq.${encodeURIComponent(job.id)}`,'id,status,provider');
    console.warn('Music provider switched from Eroq to Mureka backup',track.id);
    return {...updated,providerStatus:started.status,done:TERMINAL.has(started.status),fallback:true};
  }catch(error){
    await db.update('tracks',{provider:'mureka',status:'failed',failed_reason:`eroq_and_mureka_failed: ${error.message}`,updated_at:new Date().toISOString()},`id=eq.${encodeURIComponent(track.id)}`,'id,status,provider');
    await db.update('generation_jobs',{provider:'mureka',status:'failed',error:error.message,updated_at:new Date().toISOString()},`id=eq.${encodeURIComponent(job.id)}`,'id,status,provider');
    await rpc('refund_generation_credits',{p_user_id:track.user_id,p_amount:GENERATION_COST});
    return {...track,provider:'mureka',status:'failed',providerStatus:'failed',done:true};
  }
}

async function syncGeneration(track,job){
  const db=getAdmin();
  if(!track?.provider_task_id)return track;
  if(track.provider==='eroq'){
    try{
      const provider=await eroqRequest(`/music/generations/${encodeURIComponent(track.provider_task_id)}`);
      const item=Array.isArray(provider?.data)?provider.data[0]:(provider?.data||provider?.job||{});
      const audioUrl=item?.url||item?.audio_url||item?.audio?.url||provider?.audio_url||null;
      const status=normalizeTrackStatus(provider.status||item?.status,normalizeTrackStatus(track.status,'running'));
      if(status==='failed'||status==='timeouted'||status==='cancelled'){
        return await switchEroqToMureka(track,job,provider?.error?.message||status);
      }
      let permanentUrl=null;
      if(audioUrl&&status==='succeeded')permanentUrl=await saveAudioPermanently(track.id,track.user_id,audioUrl);
      const patch={status,failed_reason:provider.error?.message||item?.error?.message||null,updated_at:new Date().toISOString(),...(permanentUrl?{audio_url:permanentUrl}:audioUrl?{audio_url:audioUrl}:{})};
      const updated=(await db.update('tracks',patch,`id=eq.${encodeURIComponent(track.id)}`,'*'))?.[0]||track;
      await db.update('generation_jobs',{status,response:provider,error:provider.error?.message||null,updated_at:new Date().toISOString()},`id=eq.${encodeURIComponent(job.id)}`,'id,status');
      return {...updated,providerStatus:status,done:TERMINAL.has(status)};
    }catch(error){
      console.warn('Eroq unavailable; trying Mureka backup:',error.message);
      return await switchEroqToMureka(track,job,error.message);
    }
  }
  try{
    const provider=await mureka(track.instrumental?`/v1/instrumental/query/${track.provider_task_id}`:`/v1/song/query/${track.provider_task_id}`);
    const {audioUrl,streamUrl,songId}=extractChoice(provider);
    let permanentUrl=null;
    if(audioUrl&&String(provider.status||'')==='succeeded') permanentUrl=await saveAudioPermanently(track.id,track.user_id,audioUrl);
    const status=normalizeTrackStatus(provider.status,normalizeTrackStatus(track.status,'preparing'));
    const patch={status,failed_reason:provider.failed_reason||null,updated_at:new Date().toISOString(),...(permanentUrl?{audio_url:permanentUrl}:audioUrl?{audio_url:audioUrl}:{}),...(songId?{provider_song_id:songId}:{})};
    const updated=(await db.update('tracks',patch,`id=eq.${encodeURIComponent(track.id)}`,'*'))?.[0]||track;
    await db.update('generation_jobs',{status,response:provider,error:provider.failed_reason||null,updated_at:new Date().toISOString()},`id=eq.${encodeURIComponent(job.id)}`,'id,status');
    return {...updated,providerStatus:status,done:TERMINAL.has(status),streamUrl};
  }catch(e){
    await db.update('generation_jobs',{error:e.message,updated_at:new Date().toISOString()},`id=eq.${encodeURIComponent(job.id)}`,'id,error').catch(()=>{});
    throw e;
  }
}

export async function recoverPendingGenerations(){
  if(!process.env.MUREKA_API_KEY&&!process.env.EROQ_API_KEY)return;
  try{
    const db=getAdmin();
    const jobs=await db.select('generation_jobs','?select=id,track_id,user_id,provider_task_id,status&provider=in.(mureka,eroq)&status=in.(preparing,queued,running,streaming,processing)&limit=100');
    for(const job of jobs||[]){
      const tracks=await db.select('tracks',`?id=eq.${encodeURIComponent(job.track_id)}&select=*`);const track=tracks?.[0];if(!track)continue;
      backgroundPoll(track.id).catch(e=>console.warn('recovery failed',job.id,e.message));
    }
  }catch(e){console.warn('generation recovery unavailable:',e.message)}
}

router.get('/me',async(req,res)=>{try{const{user}=await requireUser(req);res.json(await getProfile(getAdmin(),user))}catch(e){res.status(e.status||500).json({error:e.message||'profile_failed'})}});

router.patch('/me',async(req,res)=>{try{const{user}=await requireUser(req);const patch={};if(typeof req.body?.display_name==='string')patch.display_name=req.body.display_name.trim().slice(0,80);if(!Object.keys(patch).length)return res.status(400).json({error:'no_changes'});const rows=await getAdmin().update('profiles',patch,`id=eq.${encodeURIComponent(user.id)}`,'id,email,credits,display_name,created_at,updated_at');if(!rows?.[0])return res.status(404).json({error:'profile_not_found'});res.json(rows[0])}catch(e){res.status(e.status||500).json({error:e.message||'profile_update_failed'})}});

router.get('/tracks',async(req,res)=>{try{const{db,user}=await requireUser(req);const rows=await db.select('tracks',`?or=(user_id.eq.${user.id},public.eq.true)&select=*&order=created_at.desc`);res.json({tracks:rows||[]})}catch(e){res.status(e.status||500).json({error:e.message||'tracks_failed'})}});

router.get('/music-capabilities',(_req,res)=>{
  const languages=['fr','en','ja','ko','pt','es','de','it','ru','zh','ee','mina','kbp','tem','ife','nawdm','bass','kon','ha','yo','tw'];
  res.json({
    provider:'eroq_primary_mureka_backup',
    primary_provider:'eroq',
    backup_provider:'mureka',
    languages:languages.map(code=>({code,provider:'eroq',fallback_provider:'mureka',vocal_status:['fr','en'].includes(code)?'available':'experimental',can_generate_vocals:true,requires_native_review:!['fr','en'].includes(code)})),
    voices:{female:true,male:true,duet:false},
    note:'Toutes les langues passent d’abord par Eroq Music One. Mureka est utilisé automatiquement en secours si Eroq refuse ou ne peut pas traiter la génération. La prise en charge et la prononciation des langues locales doivent être validées par des locuteurs natifs.'
  });
});

router.post('/generate',async(req,res)=>{
  let user,trackId,jobId,debit=false,providerName='mureka';
  try{
    ({user}=await requireUser(req));
    enforceIpRateLimit(req);
    if(user.email_confirmed_at===null) return res.status(403).json({error:'email_confirmation_required'});
    const{prompt='',lyrics='',creation_mode='classic',genre='Afrobeat',mood='joyful',language='fr',vocal_language,lyrics_language,lyrics_approved=false,duration=60,occasion='Autre',voice='female',instrumental=false}=req.body||{};
    const targetLanguage=String(vocal_language||lyrics_language||language||'fr').toLowerCase();
    providerName=process.env.EROQ_API_KEY?'eroq':'mureka';
    const creationMode=['classic','intelligent'].includes(creation_mode)?creation_mode:'classic';
    if(!prompt&&!lyrics)return res.status(400).json({error:'prompt_or_lyrics_required'});
    if(!instrumental&&!String(lyrics||'').trim())return res.status(400).json({error:'lyrics_required_before_vocal_generation'});
    if(!instrumental&&lyrics_approved!==true)return res.status(400).json({error:'lyrics_approval_required'});
    if(!instrumental&&voice==='duet')return res.status(409).json({error:'duet_not_supported_by_current_provider',provider:providerName,alternatives:['female','male']});
    if(String(prompt).length>1200||String(lyrics).length>5000)return res.status(400).json({error:'input_too_long'});
    if(Number(duration)<15||Number(duration)>420)return res.status(400).json({error:'duration_invalid'});
    const db=getAdmin();
    const active=await db.count('generation_jobs',`?user_id=eq.${encodeURIComponent(user.id)}&status=in.(preparing,queued,running,streaming,processing)`);if(active>=MAX_ACTIVE_PER_USER)return res.status(429).json({error:'too_many_active_generations',max:MAX_ACTIVE_PER_USER});
    const day=await db.count('generation_jobs',`?user_id=eq.${encodeURIComponent(user.id)}&created_at=gte.${encodeURIComponent(new Date(Date.now()-24*60*60*1000).toISOString())}`);if(day>=MAX_DAILY_GENERATIONS)return res.status(429).json({error:'daily_generation_limit',max:MAX_DAILY_GENERATIONS});
    const p=await getProfile(db,user);const debited=await rpc('consume_generation_credits',{p_user_id:user.id,p_amount:GENERATION_COST});
    if(!debited?.success)return res.status(402).json({error:'insufficient_credits',credits:debited?.credits??p.credits,required:GENERATION_COST});debit=true;
    const track={id:crypto.randomUUID(),user_id:user.id,title:titleFromPrompt(prompt,occasion),prompt,lyrics,creation_mode:creationMode,genre,mood,language:targetLanguage,duration:Number(duration),voice,instrumental,occasion,provider:providerName,status:'preparing',public:false};
    await db.insert('tracks',track,'*');trackId=track.id;
    const job=await db.insert('generation_jobs',{user_id:user.id,track_id:track.id,provider:providerName,status:'preparing',request:{prompt,lyrics,creation_mode:creationMode,genre,mood,idea_language:'fr',lyrics_language:targetLanguage,vocal_language:targetLanguage,lyrics_approved,language:targetLanguage,duration:Number(duration),occasion,voice,instrumental}},'*');jobId=job?.[0]?.id;
    let providerResponse,taskId,providerStatus;
    if(providerName==='eroq'){
      try{
        const started=await startEroqSong({lyrics,genre,mood,language:targetLanguage,voice,duration,title:track.title,instrumental});
        providerResponse=started.response;taskId=started.id;providerStatus=normalizeTrackStatus(started.status,'queued');
      }catch(eroqError){
        console.warn('Eroq primary unavailable at submit; trying Mureka backup:',eroqError.message);
        providerName='mureka';
        let started;
        try {
          started=await startMurekaSong(track);
        } catch (murekaError) {
          const bothQuota=/credit|balance|quota|billing/i.test(String(eroqError.message||''))&&/credit|balance|quota|billing/i.test(String(murekaError.message||''));
          const combined=Object.assign(new Error(bothQuota?'music_providers_quota_insufficient':'music_providers_unavailable'),{
            status:503,
            payload:{
              primary_provider:'eroq',
              primary_error:String(eroqError.message||'eroq_unavailable').slice(0,300),
              backup_provider:'mureka',
              backup_error:String(murekaError.message||'mureka_unavailable').slice(0,300)
            }
          });
          throw combined;
        }
        providerResponse={...started.response,fallback_from:'eroq',fallback_reason:String(eroqError.message||'eroq_unavailable').slice(0,300)};
        taskId=started.taskId;providerStatus=started.status;
      }
    }else{
      const started=await startMurekaSong(track);
      providerResponse=started.response;taskId=started.taskId;providerStatus=started.status;
    }
    if(!taskId)throw new Error(`${providerName}_task_id_missing`);
    await db.update('tracks',{provider:providerName,provider_task_id:taskId,status:providerStatus,updated_at:new Date().toISOString()},`id=eq.${encodeURIComponent(track.id)}`,'id,status,provider,provider_task_id');
    await db.update('generation_jobs',{provider:providerName,provider_task_id:taskId,status:providerStatus,response:providerResponse,updated_at:new Date().toISOString()},`id=eq.${encodeURIComponent(jobId)}`,'id,status,provider,provider_task_id');
    setTimeout(()=>backgroundPoll(track.id).catch(()=>{}),1000);
    res.status(202).json({id:track.id,jobId,taskId,status:providerStatus,provider:providerName,primaryProvider:'eroq',backupProvider:'mureka',fallback:providerName==='mureka',credits:(p.credits||0)-GENERATION_COST,title:track.title});
  }catch(e){
    if(user&&debit){try{await rpc('refund_generation_credits',{p_user_id:user.id,p_amount:GENERATION_COST});if(trackId)await getAdmin().update('tracks',{status:'failed',failed_reason:e.message,updated_at:new Date().toISOString()},`id=eq.${encodeURIComponent(trackId)}`,'id,status');if(jobId)await getAdmin().update('generation_jobs',{status:'failed',error:e.message,updated_at:new Date().toISOString()},`id=eq.${encodeURIComponent(jobId)}`,'id,status');}catch(r){console.error('credit rollback failed',r)}}
    console.error('generation failed',e);res.status(e.status||500).json({error:e.message||'generation_failed',provider:providerName,details:e.payload})
  }
});

async function backgroundPoll(trackId){
  const db=getAdmin();
  for(let i=0;i<120;i++){
    try{
      const tracks=await db.select('tracks',`?id=eq.${encodeURIComponent(trackId)}&select=*`);const track=tracks?.[0];if(!track)return;
      const jobs=await db.select('generation_jobs',`?track_id=eq.${encodeURIComponent(trackId)}&select=*&order=created_at.desc&limit=1`);const job=jobs?.[0];if(!job||!track.provider_task_id)return;
      const updated=await syncGeneration(track,job);if(updated.done)return;
    }catch(e){if(i===119)console.warn('background generation ended with error',trackId,e.message)}
    await new Promise(r=>setTimeout(r,3000));
  }
}

router.get('/generation/:trackId',async(req,res)=>{try{const{user}=await requireUser(req);const rows=await getAdmin().select('tracks',`?id=eq.${encodeURIComponent(req.params.trackId)}&user_id=eq.${encodeURIComponent(user.id)}&select=*`);const track=rows?.[0];if(!track)return res.status(404).json({error:'not_found'});const jobs=await getAdmin().select('generation_jobs',`?track_id=eq.${encodeURIComponent(track.id)}&user_id=eq.${encodeURIComponent(user.id)}&select=*&order=created_at.desc&limit=1`);const job=jobs?.[0];if(track.provider_task_id&&job&&!TERMINAL.has(track.status))return res.json(await syncGeneration(track,job));res.json({...track,providerStatus:track.status,done:TERMINAL.has(track.status)});}catch(e){res.status(e.status||500).json({error:e.message||'generation_status_failed'})}});

router.get('/tracks/:id/download',async(req,res)=>{
  try{
    const{user}=await requireUser(req);
    const rows=await getAdmin().select('tracks',`?id=eq.${encodeURIComponent(req.params.id)}&user_id=eq.${encodeURIComponent(user.id)}&select=id,title,audio_url,status`);
    const track=rows?.[0];
    if(!track)return res.status(404).json({error:'not_found'});
    if(track.status!=='succeeded'||!track.audio_url)return res.status(409).json({error:'audio_not_ready'});
    let source;try{source=new URL(track.audio_url)}catch{return res.status(502).json({error:'audio_url_invalid'})}
    if(source.protocol!=='https:')return res.status(502).json({error:'audio_url_invalid'});
    const upstream=await fetch(source,{signal:AbortSignal.timeout(30000)});
    if(!upstream.ok)return res.status(502).json({error:'audio_source_unavailable'});
    const type=upstream.headers.get('content-type')||'audio/mpeg';
    if(!type.startsWith('audio/')&&type!=='application/octet-stream')return res.status(502).json({error:'audio_source_invalid'});
    const bytes=Buffer.from(await upstream.arrayBuffer());
    if(!bytes.length||bytes.length>50*1024*1024)return res.status(502).json({error:'audio_file_size_invalid'});
    const filename=(String(track.title||'izisono-chanson').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-zA-Z0-9_-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,70)||'izisono-chanson')+'.mp3';
    res.set({'Content-Type':type,'Content-Length':String(bytes.length),'Content-Disposition':`attachment; filename="${filename}"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
    res.status(200).send(bytes);
  }catch(e){console.error('track download failed',e);res.status(e.status||502).json({error:e.message||'download_failed'})}
});
router.patch('/tracks/:id',async(req,res)=>{try{const{user}=await requireUser(req);const allowed={};if(typeof req.body.public==='boolean')allowed.public=req.body.public;if(typeof req.body.title==='string')allowed.title=req.body.title.slice(0,120);if(!Object.keys(allowed).length)return res.status(400).json({error:'no_changes'});const rows=await getAdmin().update('tracks',{...allowed,updated_at:new Date().toISOString()},`id=eq.${encodeURIComponent(req.params.id)}&user_id=eq.${encodeURIComponent(user.id)}`,'*');if(!rows?.[0])return res.status(404).json({error:'not_found'});res.json(rows[0])}catch(e){res.status(e.status||500).json({error:e.message||'update_failed'})}});
router.delete('/tracks/:id',async(req,res)=>{try{const{user}=await requireUser(req);await getAdmin().remove('tracks',`id=eq.${encodeURIComponent(req.params.id)}&user_id=eq.${encodeURIComponent(user.id)}`);res.json({ok:true})}catch(e){res.status(e.status||500).json({error:e.message||'delete_failed'})}});
router.get('/occasions',(_req,res)=>res.json({occasions:[['birthday','🎂','Anniversaire'],['wedding','💒','Mariage'],['love','💕','Déclaration'],['success','🎓','Réussite'],['party','🎉','Fête'],['tribute','🕯️','Hommage'],['encouragement','💪','Encouragement'],['other','✨','Autre']].map(([id,icon,name])=>({id,icon,name}))}));
router.get('/styles',(_req,res)=>res.json({styles:['Afrobeat','Amapiano','Zouk','Coupé Décalé','Highlife','Gospel','Rap','R&B','Pop','Acoustique','Lo-fi','Reggae','Dancehall','Drill','Cinematic']}));

export default router;
