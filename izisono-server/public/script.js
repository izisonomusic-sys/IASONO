const API='/api';
const LANGS=[
  ['fr','🇫🇷 Français'],['en','🇬🇧 English'],['ee','🇹🇬 Eʋegbe (Ewe)'],['mina','🇹🇬 Mina / Gen'],['kbp','🇹🇬 Kabyè'],['tem','🇹🇬 Tem'],['ife','🇹🇬 Ifè'],['nawdm','🇹🇬 Nawdm'],['bass','🇹🇬 Bassar'],['kon','🇹🇬 Konkomba'],['ha','🌍 Hausa'],['yo','🌍 Yoruba'],['tw','🌍 Twi']
];
function safeLocalJson(key,fallback){try{const raw=localStorage.getItem(key);return raw?JSON.parse(raw):fallback}catch(e){console.warn('localStorage reset:',key,e);localStorage.removeItem(key);return fallback}}
const state={lang:localStorage.getItem('izisono_lang')||'fr',occasion:'birthday',creationMode:'intelligent',supabase:null,user:null,config:null,profile:null,notifications:safeLocalJson('izisono_notifications',[]),plans:[],selectedPlan:localStorage.getItem('izisono_selected_plan')||'popular',paymentMethod:'',paymentCountry:'TG',paymentCurrency:'XOF',paymentCurrencyEnabled:true,paymentMethods:[]};
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
function toast(m){const x=$('#toast');x.textContent=m;x.classList.add('show');setTimeout(()=>x.classList.remove('show'),3200)}
function addNotification(title,text){state.notifications.unshift({id:Date.now(),title,text,time:new Date().toISOString()});state.notifications=state.notifications.slice(0,12);localStorage.setItem('izisono_notifications',JSON.stringify(state.notifications));renderNotifications();}
function renderNotifications(){const list=$('#notificationList');if(!list)return;list.innerHTML=state.notifications.length?state.notifications.map(n=>`<div class="notification-item"><span>♪</span><div><b>${esc(n.title)}</b><p>${esc(n.text)}</p><small>${new Date(n.time).toLocaleString()}</small></div></div>`).join(''):'<div class="notification-empty">Aucune notification pour le moment.</div>';$('#notificationDot').hidden=!state.notifications.length;}
async function api(path,opt={}){const headers={'Content-Type':'application/json','Accept-Language':state.lang,...(opt.headers||{})};if(state.supabase){const {data}=await state.supabase.auth.getSession();if(data.session?.access_token)headers.Authorization=`Bearer ${data.session.access_token}`;}const r=await fetch(API+path,{...opt,headers});const body=await r.json().catch(()=>({}));if(!r.ok){const messages={'You exceeded your current quota, please check your plan and billing details':'Le quota du fournisseur musical est insuffisant. Vérifie le solde API du fournisseur concerné.',music_providers_quota_insufficient:'Eroq est le fournisseur principal, mais son solde est insuffisant ; Mureka, le fournisseur de secours, n’a pas non plus assez de quota. Recharge les crédits API Eroq pour rétablir la génération. La génération n’a pas abouti.',music_providers_unavailable:'Eroq n’a pas pu lancer la chanson et Mureka n’a pas pu prendre le relais. Réessaie plus tard ou vérifie les deux services.',email_confirmation_required:'Confirme ton adresse email avant de générer une chanson.',generation_rate_limited:'Trop de demandes. Attends une minute puis réessaie.',too_many_active_generations:'Tu as déjà trop de générations en cours.',daily_generation_limit:'La limite quotidienne de générations a été atteinte.',insufficient_credits:'Tu n’as pas assez de Notes.',mureka_api_key_missing:'Le service Mureka n’est pas configuré.',eroq_api_key_missing:'La clé API Eroq est absente du serveur.',eroq_api_key_invalid:'La clé API Eroq est invalide ou révoquée. Remplace-la dans Render.',paydunya_credentials_missing:'Le paiement PayDunya n’est pas encore configuré côté serveur.',invalid_phone_number:'Vérifie le numéro de téléphone et son indicatif.',payment_confirmation_code_required:'Le code demandé par cet opérateur est obligatoire.',invalid_payment_method_for_country:'Ce moyen de paiement ne correspond pas au pays sélectionné.'};throw new Error(messages[body.error]||body.error||body.message||'Erreur');}return body}
async function bootSupabase(){
  const cfg=await api('/config');
  state.config=cfg;
  if(!cfg.supabase?.url||!cfg.supabase?.publishableKey)throw new Error('Supabase non configuré');
  let createClient;
  try{
    ({createClient}=await import('https://esm.sh/@supabase/supabase-js@2'));
  }catch(first){
    console.warn('Supabase CDN esm.sh indisponible, tentative jsDelivr',first);
    try{
      ({createClient}=await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm'));
    }catch(second){
      throw new Error('Impossible de charger le module Supabase. Vérifie ta connexion ou désactive le bloqueur de contenu.');
    }
  }
  state.supabase=createClient(cfg.supabase.url,cfg.supabase.publishableKey);
  let recoveryOpened=false;
  state.supabase.auth.onAuthStateChange((event,session)=>{
    state.user=session?.user||null;renderAuth();
    if(event==='PASSWORD_RECOVERY'){recoveryOpened=true;setTimeout(()=>openRecovery(true),0);}
    // Auth callbacks run under the Supabase lock; defer calls that read the session.
    setTimeout(()=>{loadTracks();loadCredits();renderProfile();},0);
  });
  const {data,error}=await state.supabase.auth.getUser();
  if(error&&error.name!=='AuthSessionMissingError')console.warn('Supabase getUser:',error.message);
  state.user=data?.user||null;
  if(new URLSearchParams(location.search).get('auth')==='recovery'){
    if(!recoveryOpened){openRecovery(!!state.user);if(!state.user)$('#recoveryMessage').textContent='Ce lien est invalide ou expiré. Demandez un nouveau lien.';}
    const url=new URL(location.href);url.searchParams.delete('auth');history.replaceState({},'',url.pathname+url.search+url.hash);
  }
}
function renderAuth(){if(window.zenit){if(state.user)window.zenit.identify(state.user.id,{language:state.lang});else window.zenit.identify(null);}document.querySelectorAll('[data-signup]').forEach(b=>b.hidden=!!state.user);const b=$('#loginBtn'), mobile=$('#mobileProfileBtn'), bottom=$('#bottomProfileAvatar'), avatar=$('#mobileProfileAvatar');if(state.user){const label=(state.user.email||'Compte').split('@')[0];b.textContent=`${label} · Profil`;b.onclick=()=>showPage('profile');const initial=(label.charAt(0)||'U').toUpperCase();if(avatar)avatar.textContent=initial;if(bottom)bottom.textContent=initial;}else{b.textContent='Se connecter';b.onclick=login;if(avatar)avatar.textContent='I';if(bottom)bottom.textContent='◉';}if(mobile)mobile.onclick=()=>state.user?showPage('profile'):login();}
async function loadCredits(){if(!state.user){$('#creditsDisplay').textContent='Connecte-toi';$('#headerNotes').textContent='0';return}try{const d=await api('/me');state.profile=d;$('#creditsDisplay').textContent=`${d.credits} Notes`;
$('#headerNotes').textContent=d.credits;$('#notesBalance').textContent=d.credits;renderProfile();}catch{}}
async function loadOccasions(){try{const d=await api('/occasions');$('#occasionGrid').innerHTML=d.occasions.map(o=>`<button type="button" class="occasion ${o.id===state.occasion?'selected':''}" data-id="${o.id}"><span>${o.icon}</span><b>${o.name}</b></button>`).join('');document.querySelectorAll('.occasion').forEach(b=>b.onclick=()=>{state.occasion=b.dataset.id;document.querySelectorAll('.occasion').forEach(x=>x.classList.remove('selected'));b.classList.add('selected')})}catch{toast('Les occasions sont indisponibles. Vérifie ta connexion Internet.');}}
async function loadTracks(){const list=$('#trackList');if(!state.user){list.innerHTML='<div class="empty">Connecte-toi pour retrouver tes créations.</div>';return}try{const d=await api('/tracks');const tracks=d.tracks||[];$('#profileSongs').textContent=tracks.filter(t=>t.user_id===state.user.id).length;if(!tracks.length){list.innerHTML='<div class="empty">Aucune création pour le moment. Ta première chanson apparaîtra ici.</div>';return}list.innerHTML=tracks.map(t=>`<article class="track-row" data-track-id="${esc(t.id)}"><div class="mini-cover">♪</div><div class="track-info"><h3>${esc(t.title)}</h3><p>${esc(t.genre||'')} · ${esc(t.mood||'')} · ${new Date(t.created_at).toLocaleDateString()}</p></div>${t.audio_url?`<audio controls src="${esc(t.audio_url)}"></audio>`:`<span class="track-status">${esc(t.status)}</span>`}<div class="track-actions"><a class="btn ghost" href="/api/tracks/${encodeURIComponent(t.id)}/download" download="${esc(t.title)}.mp3">↓ Télécharger</a><button type="button" class="btn danger delete-track" data-id="${esc(t.id)}">🗑 Supprimer</button></div></article>`).join('');document.querySelectorAll('.delete-track').forEach(b=>b.onclick=()=>deleteTrack(b.dataset.id));}catch(e){console.error(e)}}
async function deleteTrack(id){const track=document.querySelector(`.track-row[data-track-id="${CSS.escape(id)}"]`);const title=track?.querySelector('h3')?.textContent||'cette chanson';if(!confirm(`Supprimer définitivement « ${title} » ?\n\nCette action ne peut pas être annulée.`))return;const btn=track?.querySelector('.delete-track');if(btn){btn.disabled=true;btn.textContent='Suppression…';}try{await api('/tracks/'+encodeURIComponent(id),{method:'DELETE'});addNotification('Chanson supprimée',`« ${title} » a été supprimée de ta bibliothèque.`);toast('Chanson supprimée.');await loadTracks();}catch(e){if(btn){btn.disabled=false;btn.textContent='🗑 Supprimer';}toast(e.message||'Impossible de supprimer la chanson.')}}
async function loadPlans(){
  try{
    const d=await api('/billing/plans?country='+encodeURIComponent(state.paymentCountry||'TG'));
    state.plans=d.plans||[];state.paymentCurrency=d.currency||'XOF';state.paymentMethods=d.payment_methods||[];state.paymentMethodsError=d.payment_methods_error||'';
    renderPaymentMethods();
    const currency=d.display_currency||d.currency||'XOF';
    $('#notePlanGrid').innerHTML=state.plans.map(p=>`<article class="note-plan ${p.popular?'popular-plan':''}" data-plan="${p.id}"><span class="plan-tag">${p.popular?'POPULAIRE':p.id==='discovery'?'DÉCOUVERTE':'PREMIUM'}</span><h3>${esc(p.name)}</h3><strong>${p.credits} Notes</strong><b>${Number(p.display_price??p.price).toLocaleString('fr-FR',{minimumFractionDigits:0,maximumFractionDigits:2})} ${esc(currency)}</b><p>${esc(p.description||'Recharge ton solde')}</p><button class="btn ${p.popular?'primary':'ghost'} select-plan" data-plan="${p.id}">${state.selectedPlan===p.id?'✓ Sélectionné':'Choisir'}</button></article>`).join('');
    document.querySelectorAll('.select-plan').forEach(btn=>btn.onclick=e=>{e.stopPropagation();selectPlan(btn.dataset.plan)});
    document.querySelectorAll('.note-plan').forEach(card=>card.onclick=()=>selectPlan(card.dataset.plan));
    updatePlanSelection();
    document.querySelectorAll('[data-local-plan-price]').forEach(el=>{const p=state.plans.find(x=>x.id===el.dataset.localPlanPrice);if(p)el.textContent=Number(p.display_price??p.price).toLocaleString('fr-FR',{minimumFractionDigits:0,maximumFractionDigits:2})+' '+currency;});
  }catch(e){console.error('Chargement des forfaits:',e);state.plans=[];state.paymentMethods=[];renderPaymentMethods();document.querySelectorAll('[data-local-plan-price]').forEach(el=>{el.textContent='Prix indisponible';});$('#paymentPlanPrice')&&($('#paymentPlanPrice').textContent='Indisponible');updatePlanSelection();if($('#notePlanGrid'))$('#notePlanGrid').innerHTML='<p class="empty">Les tarifs sont momentanément indisponibles. Réessaie dans un instant.</p>';}
}

function selectPlan(planId){
  const plan=state.plans.find(p=>p.id===planId);
  if(!plan)return toast('Ce forfait n’est plus disponible. Actualise la page puis réessaie.');
  state.selectedPlan=plan.id;
  try{localStorage.setItem('izisono_selected_plan',plan.id);}catch(e){console.warn('Impossible de mémoriser le forfait sélectionné:',e);}
  updatePlanSelection();
  updatePaymentSummary();
}

function renderPaymentMethods(){
  const host=$('#paymentMethods');if(!host)return;
  state.paymentMethod=state.paymentMethods[0]?.code||'';
  const payButton=$('#payNowBtn');if(payButton)payButton.disabled=!state.paymentCurrencyEnabled||!state.paymentMethods.length;
  host.innerHTML=state.paymentMethods.length?state.paymentMethods.map((m,i)=>`<button type="button" class="payment-method ${i===0?'selected':''}" data-method="${esc(m.code)}"><span class="method-icon">${esc(m.icon||'📱')}</span><span><b>${esc(m.name)}</b><small>${esc(m.short||m.name)}</small></span><span class="method-check">✓</span></button>`).join(''):(state.paymentMethodsError?'<p class="empty">Les moyens de paiement sont momentanément indisponibles. Les forfaits restent affichés ; réessaie dans un instant.</p>':'<p class="empty">Aucun moyen de paiement disponible pour ce pays.</p>');
  const extra=$('#paymentExtraCode'),extraLabel=$('#paymentExtraCodeLabel'),extraField=$('#paymentExtraCodeField'),extraHint=$('#paymentExtraCodeHint');
  const updateExtra=method=>{if(!extra||!extraLabel||!extraField)return;extraField.hidden=!method?.requiresCode;extra.required=!!method?.requiresCode;extraLabel.textContent=method?.codeLabel||'Code de confirmation';if(extraHint)extraHint.textContent=method?.codeHint||'';if(!method?.requiresCode)extra.value='';};
  updateExtra(state.paymentMethods[0]);
  host.querySelectorAll('.payment-method').forEach(btn=>btn.onclick=()=>{state.paymentMethod=btn.dataset.method;host.querySelectorAll('.payment-method').forEach(x=>x.classList.toggle('selected',x===btn));updateExtra(state.paymentMethods.find(m=>m.code===state.paymentMethod));});
}
async function loadPaymentCountries(){
  try{
    const d=await api('/billing/countries');
    const countries=d.countries||[];
    const selectors=[$('#paymentCountry'),$('#pricingCountry')].filter(Boolean);
    const options=countries.map(c=>'<option value="'+c.code+'">'+esc(c.name)+' — '+esc(c.currency)+(c.currency_enabled?'':' (paiement non activé)')+'</option>').join('');
    let selected=countries.find(c=>c.code===state.paymentCountry)||countries.find(c=>c.code==='TG');
    if(selected){state.paymentCountry=selected.code;state.paymentCurrencyEnabled=!!selected.currency_enabled;}
    const countryHint=$('#paymentCountryHint'),phoneInput=$('#paymentPhone');
    const updateCountryHint=()=>{const c=countries.find(x=>x.code===state.paymentCountry);if(countryHint)countryHint.textContent=c?`Moyens de paiement disponibles pour ${c.name}. Prix et paiements en FCFA (XOF).`:'Sélectionne ton pays.';if(phoneInput&&c)phoneInput.placeholder=`Ex. +${c.dial} …`;};
    selectors.forEach(select=>{
      select.innerHTML=options;select.value=state.paymentCountry;
      select.onchange=async()=>{state.paymentCountry=select.value;selected=countries.find(c=>c.code===state.paymentCountry);state.paymentCurrencyEnabled=!!selected?.currency_enabled;selectors.forEach(other=>{other.value=state.paymentCountry;});updateCountryHint();await loadPlans();updatePaymentSummary();};
    });
    updateCountryHint();
    await loadPlans();
  }catch(e){console.warn('Pays de paiement indisponibles',e);await loadPlans();}
}
function updatePlanSelection(){const plan=state.plans.find(p=>p.id===state.selectedPlan);const currency=plan?.currency||state.paymentCurrency||'XOF';document.querySelectorAll('.note-plan').forEach(c=>{const yes=c.dataset.plan===state.selectedPlan;c.classList.toggle('selected-plan',yes);const b=c.querySelector('.select-plan');if(b){b.textContent=yes?'✓ Sélectionné':'Choisir';const popular=state.plans.find(p=>p.id===c.dataset.plan)?.popular;b.classList.toggle('primary',!!(yes||popular));b.classList.toggle('ghost',!(yes||popular));}});const btn=$('#continuePlanBtn');if(!btn)return;btn.disabled=!plan;$('#selectedPlanLabel').textContent=plan?`${plan.name} · ${plan.credits} Notes · ${Number(plan.display_price??plan.price).toLocaleString('fr-FR',{minimumFractionDigits:0,maximumFractionDigits:2})} ${currency}`:'Aucun forfait sélectionné';$('#selectedPlanHint').textContent=plan?'Prêt ? Continue vers le choix du paiement.':'Sélectionne une offre pour continuer.';}
function updatePaymentSummary(){
  const plan=state.plans.find(p=>p.id===state.selectedPlan);if(!plan)return;
  const currency=plan.currency||state.paymentCurrency||'XOF';
  $('#paymentPlanName').textContent=plan.name;$('#paymentPlanCredits').textContent=`${plan.credits} Notes`;
  $('#paymentPlanSongs').textContent=`${Math.floor(plan.credits/2)} chanson${plan.credits>2?'s':''}`;
  $('#paymentPlanPrice').textContent=`${Number(plan.display_price??plan.price).toLocaleString('fr-FR',{minimumFractionDigits:0,maximumFractionDigits:2})} ${currency}`;
}
function showPaymentPage(){if(!state.plans.find(p=>p.id===state.selectedPlan))return toast('Choisis d’abord un forfait.');updatePaymentSummary();showPage('payment');loadPaymentCountries();}
async function buyPlan(plan){
  if(!state.user)return login();
  const phone=($('#paymentPhone')?.value||'').trim(),btn=$('#payNowBtn');
  const selected=state.paymentMethods.find(m=>m.code===state.paymentMethod);
  const extraCode=($('#paymentExtraCode')?.value||'').trim();
  if(!phone){toast('Entre ton numéro de téléphone.');$('#paymentPhone')?.focus();return;}
  if(!selected){toast('Aucun moyen de paiement n’est activé pour ce pays.');return;}
  if(selected.requiresCode&&!extraCode){toast(selected.codeLabel+' requis.');$('#paymentExtraCode')?.focus();return;}
  if(btn){btn.disabled=true;btn.textContent='Lancement…';}
  try{
    const d=await api('/billing/checkout',{method:'POST',body:JSON.stringify({plan,payment_method:state.paymentMethod,phone,country:state.paymentCountry,extra_code:extraCode})});
    addNotification('Paiement lancé',d.message||'Confirme la demande de paiement sur ton téléphone.');
    if(d.next_action?.url){location.href=d.next_action.url;return;}
    if(d.confirmation_required){
      const authorizationCode=window.prompt('Wizall : saisis le code de confirmation reçu après la demande de paiement.');
      if(authorizationCode?.trim()){
        const confirmed=await api('/billing/wizall-confirm',{method:'POST',body:JSON.stringify({payment_id:d.payment_id,transaction_id:d.confirmation_transaction_id,authorization_code:authorizationCode.trim(),phone})});
        if(confirmed.credited){toast('Paiement confirmé : tes Notes sont ajoutées.');await loadCredits();showPage('notes');return;}
      }else{toast('Paiement lancé. La confirmation Wizall reste à terminer.');return;}
    }
    if(d.pending_confirmation){toast(d.message||'Confirme le paiement sur ton téléphone.');await pollPaymentStatus(d.payment_id);}
    else if(d.credited||['completed','success'].includes(String(d.status||'').toLowerCase())){toast(`Paiement confirmé : +${d.plan?.credits||0} Notes`);await loadCredits();showPage('notes');}
  }catch(e){toast(e.message||'Impossible de lancer le paiement.');}
  finally{if(btn){btn.disabled=false;btn.textContent='Payer maintenant';}}
}
async function pollPaymentStatus(paymentId){
  if(!paymentId)return;
  for(let i=0;i<40;i++){
    await new Promise(r=>setTimeout(r,3000));
    try{
      const r=await api('/billing/verify/'+encodeURIComponent(paymentId));
      const status=String(r.status||'').toLowerCase();
      if(r.credited||['success','completed'].includes(status)){
        addNotification('Notes ajoutées',`${r.creditsAdded||0} Notes ont été ajoutées à ton compte.`);
        toast(`Paiement confirmé : +${r.creditsAdded||0} Notes`);
        await loadCredits();
        return;
      }
      if(['failed','cancelled','canceled'].includes(status)){
        toast('Le paiement n’a pas été confirmé. Tu peux réessayer.');
        return;
      }
    }catch(e){console.warn('SoftPay status check failed',e);}
  }
  toast('La demande est encore en cours. Valide le paiement sur ton téléphone ; ton solde sera actualisé automatiquement après confirmation.');
}
function showPage(page,{updateUrl=true,behavior='smooth'}={}){
  const pages=['profile','notes','payment'];
  const isAccount=pages.includes(page);
  // Hide public sections first, then reveal the selected account section.
  // The old order hid #notes again because it is a child of <main>.
  document.querySelectorAll('main>section').forEach(section=>{section.hidden=isAccount;});
  pages.forEach(id=>{const el=$('#'+id);if(el)el.hidden=id!==page;});
  if(updateUrl)history.replaceState({izisonoPage:page},'',location.pathname+(page&&page!=='home'?'#'+page:'#top'));
  requestAnimationFrame(()=>{const el=$('#'+page);if(el&&!el.hidden)el.scrollIntoView({behavior,block:'start'});});
  if(page==='notes'){loadCredits();loadPlans();}
  if(page==='profile'){renderProfile();loadCredits();}
  if(page==='payment'){loadPlans();}
}
function restoreMain({updateUrl=true,behavior='smooth',preserveScroll=false}={}){['profile','notes','payment'].forEach(id=>{const el=$('#'+id);if(el)el.hidden=true});document.querySelectorAll('main>section').forEach(x=>x.hidden=false);if(updateUrl)history.replaceState({izisonoPage:'top'},'',location.pathname+'#top');if(!preserveScroll)requestAnimationFrame(()=>window.scrollTo({top:0,behavior}));}
function renderProfile(){if(!state.user)return;const email=state.user.email||'';const name=state.profile?.display_name||localStorage.getItem('izisono_profile_name')||email.split('@')[0]||'Utilisateur';const initial=name.charAt(0).toUpperCase();$('#profileName').textContent=name;$('#profileEmail').textContent=email;$('#profileAvatar').textContent=initial;$('#profileNotes').textContent=state.profile?.credits??0;const input=$('#profileDisplayName');if(input&&document.activeElement!==input)input.value=name;const created=state.user.created_at?new Date(state.user.created_at):new Date();$('#profileMember').textContent=`Membre depuis ${created.toLocaleDateString('fr-FR',{month:'long',year:'numeric'})}`;}
async function saveProfile(){if(!state.user)return login();const input=$('#profileDisplayName'),hint=$('#profileSaveHint'),btn=$('#saveProfileBtn');const display_name=(input?.value||'').trim();if(!display_name)return toast('Entre un nom ou un pseudo.');if(btn){btn.disabled=true;btn.textContent='Enregistrement�';}try{const d=await api('/me',{method:'PATCH',body:JSON.stringify({display_name})});state.profile={...(state.profile||{}),...d};localStorage.setItem('izisono_profile_name',display_name);renderProfile();renderAuth();if(hint)hint.textContent='Profil enregistr�.';toast('Profil mis � jour.');}catch(e){if(hint)hint.textContent=e.message||'Erreur';toast(e.message||'Impossible de mettre � jour le profil.');}finally{if(btn){btn.disabled=false;btn.textContent='Enregistrer';}}}
async function waitForGeneration(trackId,provider='mureka'){for(let i=0;i<120;i++){const d=await api('/generation/'+trackId);const status=d.providerStatus||d.status||'preparing';const labels={preparing:'Préparation…',queued:'Dans la file…',running:'Composition en cours…',streaming:'Finalisation de l’audio…',processing:'Composition en cours…',succeeded:'Terminée'};const activeProvider=d.provider||provider;$('#resultMeta').textContent=`${activeProvider==='eroq'?'Eroq':'Mureka (secours)'} · ${labels[status]||status}`;if(d.streamUrl)$('#audioPlayer').src=d.streamUrl;if(d.done){if(d.status!=='succeeded')throw new Error(d.failed_reason||'La génération a échoué.');if(!d.audio_url&&!d.streamUrl)throw new Error('Le moteur a terminé sans retourner de fichier audio.');return d;}await new Promise(r=>setTimeout(r,3000));}throw new Error('La génération prend trop de temps. Tu peux retrouver son statut dans ta bibliothèque.')}
let cachedMusicCapabilities=null;
async function refreshMusicCapability(){
  try{
    cachedMusicCapabilities=await api('/music-capabilities');
    const lang=$('#songLanguageSelect')?.value||'fr',voice=$('#voiceSelect')?.value||'female';
    const item=cachedMusicCapabilities.languages?.find(x=>x.code===lang);
    const notice=$('#languageCapabilityNotice');
    if(notice){
      if($('#instrumental')?.checked)notice.textContent='Instrumental : aucune langue chantée ne sera utilisée.';
      else if(voice==='duet'&&!cachedMusicCapabilities.voices?.duet)notice.textContent='Le vrai duo féminin + masculin n’est pas encore disponible avec le moteur actuel.';
      else if(item&&!item.can_generate_vocals)notice.textContent='Le chant dans cette langue n’est pas encore disponible avec le moteur actuel. Les paroles peuvent être préparées, mais la génération vocale sera bloquée.';
      else if(item?.vocal_status==='experimental')notice.textContent='Eroq est le moteur principal pour cette langue, en mode expérimental. Vérifie les paroles et la prononciation à l’écoute ; Mureka ne garantit officiellement que 10 langues.';else notice.textContent='Eroq est le moteur principal. Mureka prendra automatiquement le relais si Eroq est indisponible.';
    }
    return cachedMusicCapabilities;
  }catch(error){return null;}
}
async function generate(e){e.preventDefault();if(!state.user)return login();const btn=$('#submitBtn');if(btn.disabled)return;const prompt=state.creationMode==='classic'?($('#promptInput')?.value.trim()||''):($('#promptPreview')?.value.trim()||$('#promptInput').value.trim()),lyrics=$('#lyricsInput').value.trim(),targetLanguage=$('#songLanguageSelect').value;if(!prompt&&!lyrics)return toast(state.creationMode==='classic'?'Colle ton prompt musical avant de continuer.':'Raconte d’abord ton histoire.');if(!$('#instrumental').checked&&!lyrics){await generateAiLyrics();return;}if(!$('#instrumental').checked&&!$('#lyricsApproved')?.checked){toast('Relis les paroles préparées et coche la validation avant de générer la musique.');$('#lyricsApproved')?.focus();return;}const caps=await refreshMusicCapability();const selectedCapability=caps?.languages?.find(x=>x.code===targetLanguage);if(!$('#instrumental').checked&&selectedCapability&&!selectedCapability.can_generate_vocals){toast('Le chant dans cette langue n’est pas encore disponible avec le moteur actuel. Tes Notes ne seront pas débitées.');return;}if(!$('#instrumental').checked&&$('#voiceSelect').value==='duet'&&caps?.voices&&!caps.voices.duet){toast('Le vrai duo féminin + masculin n’est pas encore pris en charge. Choisis une voix solo.');return;}if(state.profile&&Number(state.profile.credits||0)<2){toast('Tu n�as pas assez de Notes. Ach�te un forfait pour continuer.');showPage('notes');return;}btn.disabled=true;btn.textContent='Envoi au moteur musical…';$('#resultSection').hidden=false;$('#resultTitle').textContent='Cr�ation de ta chanson�';$('#resultMeta').textContent='Connexion au moteur musical…';$('#audioPlayer').removeAttribute('src');try{if(window.zenit)window.zenit.track('music_generation_started',{creation_mode:state.creationMode,occasion:state.occasion,genre:$('#genreSelect').value,mood:$('#moodSelect').value,duration:+$('#durationSelect').value,language:$('#songLanguageSelect').value,instrumental:$('#instrumental').checked});const started=await api('/generate',{method:'POST',body:JSON.stringify({prompt,lyrics,lyrics_approved:!!$('#lyricsApproved')?.checked,idea_language:'fr',lyrics_language:targetLanguage,vocal_language:targetLanguage,creation_mode:state.creationMode,occasion:state.occasion,genre:$('#genreSelect').value,mood:$('#moodSelect').value,voice:$('#voiceSelect').value,duration:+$('#durationSelect').value,language:targetLanguage,instrumental:$('#instrumental').checked})});$('#resultSection').hidden=false;$('#resultTitle').textContent=started.title||'Cr�ation en cours';$('#resultMeta').textContent=`${started.provider==='eroq'?'Eroq (principal)':'Mureka (secours)'} · tâche créée, génération en cours…`;$('#mockNotice').textContent=`IASONO essaie ${started.provider==='eroq'?'Eroq en priorité':'Mureka en secours'}. Si Eroq est indisponible, Mureka prend automatiquement le relais.`;btn.textContent='? G�n�ration IA�';const d=await waitForGeneration(started.id,started.provider);if(window.zenit)window.zenit.track('music_generation_completed',{track_id:d.id,title:d.title,genre:d.genre||$('#genreSelect').value,mood:d.mood||$('#moodSelect').value,duration:d.duration||+$('#durationSelect').value,language:$('#songLanguageSelect').value});$('#resultTitle').textContent=d.title;$('#resultMeta').textContent=`${d.genre||''} � ${d.mood||''} � ${d.duration||''}s`;$('#audioPlayer').src=d.audio_url||d.streamUrl;$('#downloadBtn').href=`/api/tracks/${encodeURIComponent(d.id)}/download`;$('#downloadBtn').setAttribute('download',`${(d.title||'izisono-chanson').replace(/[^a-z0-9_-]+/gi,'-')}.mp3`);$('#publicBtn').onclick=async()=>{await api('/tracks/'+d.id,{method:'PATCH',body:JSON.stringify({public:true})});toast('Chanson publi�e dans Explorer.');addNotification('Chanson publi�e',d.title);loadTracks()};$('#shareBtn').onclick=async()=>{if(navigator.share)await navigator.share({title:d.title,url:location.href});else await navigator.clipboard.writeText(location.href);toast('Lien copi�.');};$('#mockNotice').textContent=`Chanson générée avec ${(d.provider||started.provider)==='eroq'?'Eroq':'Mureka (secours)'}. Ton fichier est prêt.`;addNotification('Nouvelle chanson pr�te',d.title);loadTracks();loadCredits();toast('Chanson g�n�r�e avec succ�s !');navigateToHash('resultSection')}catch(err){toast(err.message)}finally{btn.disabled=false;btn.textContent='? Cr�er ma chanson � 2 Notes'}}
function updatePromptCounter(){const input=$('#promptInput'),counter=$('#promptCounter');if(input&&counter)counter.textContent=`${input.value.length}/1200`;}
function createSpeechRecognizer(input,button){const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;if(!Recognition){button.title='La dict�e vocale n�est pas disponible dans ce navigateur';button.addEventListener('click',()=>toast('La dict�e vocale n�est pas disponible dans ce navigateur. Utilise Chrome ou Edge.'));return null;}const recognition=new Recognition();recognition.continuous=false;recognition.interimResults=true;recognition.lang=state.lang==='fr'?'fr-FR':state.lang==='en'?'en-US':state.lang==='ee'?'ee-TG':'fr-FR';let base='';recognition.onstart=()=>{button.classList.add('listening');button.setAttribute('aria-pressed','true');button.textContent='?';toast('Je t��coute�');base=input.value.trim();};recognition.onresult=e=>{let text='';for(let i=e.resultIndex;i<e.results.length;i++)text+=e.results[i][0].transcript;if(text){input.value=(base?base+' ':'')+text;input.dispatchEvent(new Event('input'));}};recognition.onerror=e=>{button.classList.remove('listening');button.setAttribute('aria-pressed','false');button.textContent='??';if(e.error!=='aborted')toast(e.error==='not-allowed'?'Autorise le micro dans ton navigateur.':'Impossible d�utiliser le micro.');};recognition.onend=()=>{button.classList.remove('listening');button.setAttribute('aria-pressed','false');button.textContent='??';};button.addEventListener('click',()=>{try{recognition.start();}catch{recognition.stop();}});return recognition;}
function bindVoiceInputs(){document.querySelectorAll('.voice-input-btn').forEach(button=>{const input=document.getElementById(button.dataset.target);if(input)createSpeechRecognizer(input,button);});}
function setCreationMode(mode){if(!['classic','intelligent'].includes(mode))return;state.creationMode=mode;document.querySelectorAll('[data-creation-mode]').forEach(button=>{const active=button.dataset.creationMode===mode;button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));});const label=$('#promptFieldLabel'),help=$('#promptFieldHelp'),input=$('#promptInput'),promptButton=$('#generatePromptBtn'),details=$('.story-details'),examples=$('#promptExamples'),preview=$('#promptPreviewWrap');if(mode==='intelligent'){if(label)label.textContent='Raconte ton histoire en français';if(help)help.textContent='Décris la personne, les souvenirs et le message. IASONO transforme ton histoire en prompt musical.';if(input)input.placeholder='Ex. Raconte notre rencontre, les moments importants et ce que je veux lui dire dans cette chanson...';if(promptButton)promptButton.hidden=false;if(details)details.hidden=false;if(examples)examples.hidden=false;}else{if(label)label.textContent='Colle ton prompt musical ici';if(help)help.textContent='Tu as déjà ton prompt ? Colle-le ici. IASONO préparera les paroles dans la langue que tu choisiras.';if(input)input.placeholder='Colle ici ton prompt musical complet…';if(promptButton)promptButton.hidden=true;if(details)details.hidden=true;if(examples)examples.hidden=true;if(preview)preview.hidden=true;}const lyricsButton=$('#generateLyricsBtn');if(lyricsButton)lyricsButton.textContent=mode==='intelligent'?'✦ Préparer les paroles de mon histoire':'✦ Préparer les paroles à partir de mon prompt';}

function bindSongWorkflow(){
  const choice=$('#workflowChoice'),entry=$('#promptEntryStep'),settings=$('#songSettingsStep'),preview=$('#promptPreviewWrap');
  const showEntry=mode=>{setCreationMode(mode);choice.hidden=true;entry.hidden=false;settings.hidden=true;preview.hidden=true;$('#continueWithExistingPrompt').hidden=mode!=='classic';$('#generatePromptBtn').hidden=mode!=='intelligent';$('#aiPromptDetails').hidden=mode!=='intelligent';$('#workflowModeLabel').textContent=mode==='intelligent'?'PROMPT AVEC L’IA':'PROMPT EXISTANT';$('#promptInput').value='';$('#promptPreview').value='';$('#promptInput').focus();};
  document.querySelectorAll('[data-workflow-choice]').forEach(b=>b.addEventListener('click',()=>showEntry(b.dataset.workflowChoice)));
  $('#backToWorkflowChoice')?.addEventListener('click',()=>{entry.hidden=true;choice.hidden=false;settings.hidden=true;});
  $('#continueWithExistingPrompt')?.addEventListener('click',()=>{if(!$('#promptInput').value.trim()){toast('Colle ton prompt musical avant de continuer.');return;}openSongSettings($('#promptInput').value.trim());});
  $('#continueWithAiPrompt')?.addEventListener('click',()=>{if(!$('#promptPreview').value.trim()){toast('Crée ou complète ton prompt avant de continuer.');return;}openSongSettings($('#promptPreview').value.trim());});
  $('#backToPromptStep')?.addEventListener('click',()=>{settings.hidden=true;entry.hidden=false;});
  $('#copyPromptBtn')?.addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('#promptPreview').value);toast('Prompt copié.');}catch{toast('La copie automatique n’est pas disponible sur ce navigateur.');}});
  function openSongSettings(prompt){$('#selectedPromptSummary').textContent=prompt;entry.hidden=true;settings.hidden=false;settings.scrollIntoView({behavior:'smooth',block:'start'});}
}
function bindCreationModes(){document.querySelectorAll('[data-creation-mode]').forEach(button=>button.addEventListener('click',()=>setCreationMode(button.dataset.creationMode)));setCreationMode(state.creationMode);}
async function generateSongPrompt(){
  const btn=$('#generatePromptBtn'),story=$('#promptInput')?.value.trim();
  if(!btn)return null;
  if(!story){toast('Raconte d’abord ton histoire en français.');$('#promptInput')?.focus();return null;}
  btn.disabled=true;btn.textContent='✦ Création du prompt…';
  try{
    const d=await api('/lyrics/prompt',{method:'POST',body:JSON.stringify({story,narrator:$('#narratorInput')?.value.trim()||'',characters:$('#charactersInput')?.value.trim()||'',events:$('#eventsInput')?.value.trim()||'',message:$('#messageInput')?.value.trim()||'',occasion:state.occasion})});
    $('#promptPreview').value=d.prompt||'';$('#promptPreviewWrap').hidden=false;
    toast('Ton prompt en français est prêt. Tu peux le modifier.');return d.prompt||'';
  }catch(e){toast(e.message==='lyrics_ai_not_configured'?'Le service IA des paroles doit être configuré sur le serveur.':e.message||'Impossible de générer le prompt.');return null;}
  finally{btn.disabled=false;btn.textContent='✦ Générer mon prompt en français';}
}
async function generateAiLyrics(){
  const btn=$('#generateLyricsBtn');if(!btn)return;
  btn.disabled=true;btn.textContent='✦ Préparation des paroles…';
  try{
    let prompt=$('#promptPreview')?.value.trim()||'';
    if(state.creationMode==='classic')prompt=$('#promptInput')?.value.trim()||'';
    else if(!prompt)prompt=await generateSongPrompt();
    if(!prompt){if(state.creationMode==='classic')toast('Colle d’abord ton prompt musical.');return;}
    const suppliedLyrics=$('#lyricsInput')?.value.trim()||'',targetLanguage=$('#songLanguageSelect')?.value||'fr';
    const d=await api('/lyrics/prepare',{method:'POST',body:JSON.stringify({prompt,lyrics:suppliedLyrics,target_language:targetLanguage,mode:suppliedLyrics?'adapt':'generate',occasion:state.occasion,genre:$('#genreSelect')?.value||'Afrobeat',mood:$('#moodSelect')?.value||'joyful',voice:$('#voiceSelect')?.value||'female'})});
    $('#lyricsInput').value=d.lyrics||'';$('#lyricsInput').dispatchEvent(new Event('input',{bubbles:true}));
    if($('#lyricsApproved'))$('#lyricsApproved').checked=false;
    toast('Paroles préparées. Relis-les et coche la validation avant de lancer la musique.'+(d.requires_native_review?' Vérification par un locuteur natif recommandée.':''));
  }catch(e){const messages={lyrics_ai_not_configured:'Le service IA des paroles doit être configuré sur le serveur.',unsupported_lyrics_language:'Cette langue n’est pas encore disponible pour la préparation des paroles.'};toast(messages[e.message]||e.message||'Impossible de préparer les paroles.');}
  finally{btn.disabled=false;btn.textContent=state.creationMode==='intelligent'?'✦ Préparer les paroles de mon histoire':'✦ Préparer les paroles à partir de mon prompt';}
}
function bindPromptHelpers(){const input=$('#promptInput');$('#generatePromptBtn')?.addEventListener('click',generateSongPrompt);$('#lyricsInput')?.addEventListener('input',()=>{if($('#lyricsApproved'))$('#lyricsApproved').checked=false;});$('#songLanguageSelect')?.addEventListener('change',()=>{if($('#lyricsApproved'))$('#lyricsApproved').checked=false;refreshMusicCapability();});$('#voiceSelect')?.addEventListener('change',refreshMusicCapability);$('#instrumental')?.addEventListener('change',refreshMusicCapability);refreshMusicCapability();bindVoiceInputs();if(input){input.addEventListener('input',updatePromptCounter);updatePromptCounter();}document.querySelectorAll('[data-example]').forEach(b=>b.onclick=()=>{if(input){input.value=b.dataset.example;input.dispatchEvent(new Event('input'));input.focus();input.setSelectionRange(input.value.length,input.value.length);}});document.querySelectorAll('.demo-create').forEach(b=>b.onclick=()=>{restoreMain();navigateToHash('create');setTimeout(()=>{const p=$('#promptInput');if(p){p.value=b.dataset.demoPrompt||'';p.dispatchEvent(new Event('input'));p.focus({preventScroll:true});}const title=b.dataset.demoTitle||'';const genre=title.toLowerCase().includes('amapiano')?'Amapiano':title.toLowerCase().includes('zouk')?'Zouk':title.toLowerCase().includes('gospel')?'Gospel':'Afrobeat';if($('#genreSelect'))$('#genreSelect').value=genre;},220);});}
function login(){
  const modal=$('#loginModal');
  const message=$('#loginMessage');
  if(message)message.textContent='';
  if(!modal||!showAuthPanel(modal))return;
  $('#loginEmail').value=state.user?.email||$('#loginEmail').value;
  $('#loginPassword').value='';
  $('#loginPassword').type='password';
  const reveal=document.querySelector('[data-reveal="loginPassword"]');
  if(reveal){reveal.textContent='Afficher';reveal.setAttribute('aria-pressed','false');}
  $('#loginUsePassword').checked=true;
  $('#loginUsePassword').dispatchEvent(new Event('change'));
  const submit=$('#loginSubmit');
  submit.disabled=false;
  submit.textContent='Continuer';
  $('#loginEmail').focus();
}
function signup(){
  const modal=$('#signupModal');
  if(modal.dataset.busy==='true')return;
  if(!showAuthPanel(modal))return;
  resetAuthFields(modal);$('#signupMessage').textContent='';
  $('#signupEntry').hidden=false;$('#signupSuccess').hidden=true;modal.setAttribute('aria-labelledby','signupTitle');$('#authModal').setAttribute('aria-labelledby','signupTitle');
  $('#signupLoginPrompt').hidden=false;$('#signupLogin').hidden=false;$('#signupLogin').textContent='Se connecter';
  const submit=$('#signupSubmit');submit.disabled=false;submit.textContent='Créer mon compte';
  $('#signupEmail').focus();
}
function showLoginPanel(){login();}
function handlePaymentReturn(){const p=new URLSearchParams(location.search);const monerooId=p.get('monerooPaymentId');if(monerooId){if(state.user){api('/billing/verify/'+encodeURIComponent(monerooId)).then(r=>{if(r.credited){addNotification('Notes ajoutées',`${r.creditsAdded} Notes ont été ajoutées à ton compte.`);toast(`Paiement confirmé : +${r.creditsAdded} Notes`);loadCredits();}else if(['pending','initiated'].includes(String(r.status||'').toLowerCase()))toast('Paiement Moneroo en cours de confirmation…');else toast('Le paiement Moneroo n’a pas été confirmé.');}).catch(e=>toast(e.message));}else toast('Reconnecte-toi pour vérifier ton paiement Moneroo.');history.replaceState({},'',location.pathname+location.hash);return;}if(!p.has('payment'))return;const token=p.get('token');const cancelled=p.get('payment')==='cancelled';if(cancelled){toast('Paiement annulé. Aucun crédit n’a été ajouté.');history.replaceState({},'',location.pathname+location.hash);return;}if(token&&state.user){api('/billing/verify/'+encodeURIComponent(token)).then(r=>{if(r.credited){addNotification('Notes ajoutées',`${r.creditsAdded} Notes ont été ajoutées à ton compte.`);toast(`Paiement confirmé : +${r.creditsAdded} Notes`);loadCredits();}else if(['pending','initiated'].includes(String(r.status||'').toLowerCase())){toast('Paiement en cours de confirmation…');}else toast('Le paiement n’a pas encore été confirmé.');}).catch(e=>toast(e.message));}history.replaceState({},'',location.pathname+location.hash);}
function setMobileNavActive(target){document.querySelectorAll('[data-bottom-nav]').forEach(b=>b.classList.toggle('active',b.dataset.bottomNav===target));}
function goMobileNav(target){$('#mobileMenu').hidden=true;setMobileNavActive(target);navigateToHash(target);}
function navigateToHash(target){
  const allowed={home:'top',create:'create',library:'library',explore:'explore',notes:'pricing',pricing:'pricing',resultSection:'resultSection',aiTools:'aiTools'};
  const hash=allowed[target]||target;
  if(target==='profile'){showPage('profile');return;}
  if(target==='notes'){showPage('notes');return;}
  if(target==='payment'){showPage('payment');return;}
  const el=document.getElementById(hash);
  if(!el){history.replaceState({izisonoPage:'top'},'',location.pathname+'#top');return;}
  // Restore the main page only when an account sub-page had hidden it.
  const accountPageOpen=['profile','notes','payment'].some(id=>{const page=document.getElementById(id);return page&&!page.hidden;});
  if(accountPageOpen)restoreMain({updateUrl:false,behavior:'auto',preserveScroll:true});
  history.replaceState({izisonoPage:hash},'',location.pathname+'#'+hash);
  requestAnimationFrame(()=>requestAnimationFrame(()=>el.scrollIntoView({behavior:'smooth',block:'start'})));
}
function applyHashNavigation(){
  const hash=(location.hash||'#top').slice(1)||'top';
  if(['profile','notes','payment'].includes(hash)){showPage(hash,{updateUrl:false,behavior:'auto'});return;}
  restoreMain({updateUrl:false,behavior:'auto'});
  const target=document.getElementById(hash);
  if(target)requestAnimationFrame(()=>target.scrollIntoView({behavior:'auto',block:'start'}));
}
function bindNavigation(){
  document.querySelectorAll('a[href^="#"]').forEach(a=>a.addEventListener('click',e=>{
    const href=a.getAttribute('href');if(!href||href==='#')return;
    e.preventDefault();
    const hash=href.slice(1)||'top';
    navigateToHash(hash);
  }));
  window.addEventListener('hashchange',()=>applyHashNavigation());
  document.querySelectorAll('#pricing [data-plan]').forEach(b=>b.onclick=e=>{e.preventDefault();selectPlan(b.dataset.plan);showPaymentPage();});
  document.querySelectorAll('.tool-jump').forEach(b=>b.onclick=e=>{e.preventDefault();navigateToHash(b.dataset.toolTarget||'create');});
}
// All auth actions share the existing Supabase client and its session storage.
function authError(error){
  const messages={
    weak_password:'Ce mot de passe ne respecte pas les règles de sécurité. Utilisez un mot de passe plus long et unique, avec majuscules, minuscules, chiffres et symboles.',
    user_already_exists:'Cette adresse possède déjà un compte. Connectez-vous ou utilisez « Mot de passe oublié ».',
    email_exists:'Cette adresse possède déjà un compte. Connectez-vous ou utilisez « Mot de passe oublié ».',
    email_address_invalid:'Veuillez entrer une adresse e-mail valide.',
    over_email_send_rate_limit:'Trop de demandes. Patientez quelques minutes avant de réessayer.',
    over_request_rate_limit:'Trop de demandes. Patientez quelques minutes avant de réessayer.',
    signup_disabled:'Les inscriptions sont temporairement indisponibles. Réessayez plus tard.',
    email_provider_disabled:'La connexion par e-mail est temporairement indisponible.',
    same_password:'Choisissez un mot de passe différent de votre ancien mot de passe.',
    otp_expired:'Ce lien a expiré. Demandez un nouveau lien.',
    session_not_found:'Votre lien a expiré. Demandez un nouveau lien.',
    invalid_credentials:'Adresse e-mail ou mot de passe incorrect. Vérifie tes identifiants ou utilise « Mot de passe oublié ? ».',
    email_not_confirmed:'Confirme ton adresse e-mail avant de te connecter.',
    user_banned:'Ce compte est temporairement désactivé.'
  };
  if(messages[error?.code])return messages[error.code];
  if(error?.status===429)return messages.over_request_rate_limit;
  if(error?.message&&/fetch|network|connexion|chargement/i.test(error.message))return error.message;
  return 'Impossible de terminer cette demande. Vérifiez votre connexion et réessayez.';
}
function authFieldError(id,text){
  const field=$('#'+id);field.setAttribute('aria-invalid',String(!!text));
  $('#'+id+'Error').textContent=text;return !text;
}
function validateAuthField(id){
  const field=$('#'+id);let error='';
  if(field.type==='email'){
    if(!field.value.trim()||field.validity.typeMismatch)error='Veuillez entrer une adresse e-mail valide.';
  }else if(field.type==='checkbox'){
    if(!field.checked)error='Vous devez accepter les conditions d’utilisation et la politique de confidentialité.';
  }else if(id.endsWith('Confirm')){
    if(!field.value||field.value!==$('#'+id.replace('Confirm','Password')).value)error='Les deux mots de passe ne correspondent pas.';
  }else if(!field.value)error='Veuillez entrer un mot de passe.';
  else if(field.value.length<8)error='Le mot de passe doit contenir au minimum 8 caractères.';
  return authFieldError(id,error);
}
function validateAuthForm(form){
  const fields=[...form.querySelectorAll('input')];const valid=fields.map(f=>validateAuthField(f.id)).every(Boolean);
  if(!valid)form.querySelector('[aria-invalid="true"]')?.focus();return valid;
}
function resetAuthFields(modal){
  modal.querySelectorAll('form').forEach(f=>f.reset());
  modal.querySelectorAll('input').forEach(f=>{if($('#'+f.id+'Error'))authFieldError(f.id,'');});
  modal.querySelectorAll('[data-reveal]').forEach(b=>{
    $('#'+b.dataset.reveal).type='password';b.setAttribute('aria-pressed','false');b.textContent='Afficher';
    b.setAttribute('aria-label','Afficher le mot de passe');
  });
}
let authOpener=null;
function showAuthPanel(modal){
  const shell=$('#authModal');
  if(shell.querySelector('[data-auth-panel][data-busy="true"]'))return false;
  if(shell.hidden)authOpener=document.activeElement;
  shell.querySelectorAll('[data-auth-panel]').forEach(panel=>{
    panel.hidden=panel!==modal;
    if(panel!==modal)panel.querySelectorAll('input[type="password"],.auth-password input').forEach(input=>input.value='');
  });
  state.authMode=modal.dataset.authPanel;shell.dataset.mode=state.authMode;
  shell.setAttribute('aria-labelledby',modal.getAttribute('aria-labelledby'));
  shell.hidden=false;document.body.classList.add('auth-open');return true;
}
function hideAuthPanel(modal){
  if(modal.dataset.busy==='true')return false;
  modal.hidden=true;resetAuthFields(modal);$('#authModal').hidden=true;state.authMode=null;
  document.body.classList.remove('auth-open');
  if(authOpener?.isConnected&&!authOpener.closest('[hidden]'))authOpener.focus();else $('#loginBtn').focus();
  return true;
}
function bindAuthFields(){
  document.querySelectorAll('[data-auth-panel]').forEach(modal=>{
    modal.querySelectorAll('input').forEach(field=>{
      if(!$('#'+field.id+'Error'))return; // Keep the existing login validation unchanged.
      const check=()=>{validateAuthField(field.id);if(field.id.endsWith('Password')){
        const confirm=$('#'+field.id.replace('Password','Confirm'));if(confirm?.value)validateAuthField(confirm.id);
      }};
      field.addEventListener('blur',check);field.addEventListener('input',check);
    });
    modal.querySelectorAll('[data-reveal]').forEach(button=>{
      const input=$('#'+button.dataset.reveal);let timer;
      function hide(){input.type='password';button.textContent='Afficher';button.setAttribute('aria-pressed','false');button.setAttribute('aria-label','Afficher le mot de passe');}
      button.onclick=()=>{
        clearTimeout(timer);const visible=input.type==='password';input.type=visible?'text':'password';
        button.textContent=visible?'Masquer':'Afficher';button.setAttribute('aria-pressed',String(visible));button.setAttribute('aria-label',visible?'Masquer le mot de passe':'Afficher le mot de passe');
        if(visible)timer=setTimeout(hide,10000);
      };
      input.addEventListener('blur',()=>{clearTimeout(timer);hide();});
    });
    modal.addEventListener('keydown',e=>{
      if(e.key==='Escape'){e.preventDefault();hideAuthPanel(modal);}
      if(e.key==='Tab'){
        const nodes=[...modal.querySelectorAll('button,input,a[href]')].filter(el=>!el.disabled&&el.getClientRects().length);
        const first=nodes[0],last=nodes[nodes.length-1];
        if(e.shiftKey&&(document.activeElement===first||!nodes.includes(document.activeElement))){e.preventDefault();last?.focus();}
        else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
      }
    });
  });
}
function bindSignup(){
  bindAuthFields();bindRecovery();
  const modal=$('#signupModal'),form=$('#signupForm'),message=$('#signupMessage'),button=$('#signupSubmit');
  let registeredEmail='',resendAt=0;
  const resend=$('#signupResend');
  function updateResend(){const seconds=Math.max(0,Math.ceil((resendAt-Date.now())/1000));resend.disabled=seconds>0||modal.dataset.busy==='true';resend.textContent=seconds?`Renvoyer dans ${seconds} s`:'Renvoyer l’e-mail';}
  setInterval(()=>{if(!modal.hidden)updateResend();},1000);
  document.querySelectorAll('[data-signup]').forEach(opener=>opener.onclick=signup);
  $('#signupCancel').onclick=()=>hideAuthPanel(modal);
  $('#signupLogin').onclick=()=>{
    const email=$('#signupEmail').value.trim()||registeredEmail;
    if(modal.dataset.busy==='true')return;
    resetAuthFields(modal);showLoginPanel();$('#loginEmail').value=email;$('#loginUsePassword').checked=true;
    $('#loginUsePassword').dispatchEvent(new Event('change'));$('#loginEmail').focus();
  };
  $('#signupContinue').onclick=()=>{if(hideAuthPanel(modal)){restoreMain();navigateToHash('create');}};
  form.onsubmit=async e=>{
    e.preventDefault();if(button.disabled)return;message.textContent='';
    if(!validateAuthForm(form))return;
    if(!state.supabase){message.textContent='Le service de connexion est indisponible. Réessayez dans un instant.';return;}
    const email=$('#signupEmail').value.trim(),password=$('#signupPassword').value;
    button.disabled=true;button.textContent='Création du compte…';modal.dataset.busy='true';form.setAttribute('aria-busy','true');
    try{
      const {data,error}=await state.supabase.auth.signUp({email,password,options:{emailRedirectTo:location.origin}});
      if(error)throw error;
      registeredEmail=email;resetAuthFields(modal);button.textContent='Compte créé ✓';
      $('#signupEntry').hidden=true;$('#signupSuccess').hidden=false;modal.setAttribute('aria-labelledby','signupSuccessTitle');$('#authModal').setAttribute('aria-labelledby','signupSuccessTitle');
      const connected=!!data.session;
      $('#signupSuccessTitle').textContent=connected?'Votre studio vous attend':'Vérifiez votre adresse e-mail';
      $('#signupSuccessText').textContent=connected?'Votre compte est créé et vous êtes connecté. Tout est prêt pour votre première chanson.':'Un lien de confirmation vous a été envoyé si cette adresse peut être inscrite. Ouvrez cet e-mail pour activer votre compte.';
      $('#signupSentTo').textContent=email;$('#signupMailHint').hidden=connected;resend.hidden=connected;$('#signupContinue').hidden=!connected;
      $('#signupLoginPrompt').hidden=true;$('#signupLogin').hidden=connected;$('#signupLogin').textContent='Retour à la connexion';
      if(!connected)resendAt=Date.now()+60000;
      $('#signupSuccessTitle').focus();
    }catch(error){message.textContent=authError(error);button.disabled=false;button.textContent='Créer mon compte';}
    finally{modal.dataset.busy='false';form.setAttribute('aria-busy','false');updateResend();}
  };
  resend.onclick=async()=>{
    if(resend.disabled||Date.now()<resendAt||!registeredEmail)return;
    if(!state.supabase){message.textContent='Le service de connexion est indisponible. Réessayez dans un instant.';return;}
    modal.dataset.busy='true';resend.disabled=true;message.textContent='Envoi en cours…';
    try{
      const {error}=await state.supabase.auth.resend({type:'signup',email:registeredEmail,options:{emailRedirectTo:location.origin}});
      if(error)throw error;
      message.textContent='Si votre compte attend une confirmation, un nouveau lien a été envoyé. Vérifiez votre boîte e-mail.';
    }catch(error){message.textContent=authError(error);}
    finally{resendAt=Date.now()+60000;modal.dataset.busy='false';updateResend();}
  };
}
function openRecovery(update=false){
  const modal=$('#recoveryModal');if(!showAuthPanel(modal))return;resetAuthFields(modal);
  $('#recoveryRequestForm').hidden=update;$('#recoveryUpdateForm').hidden=!update;
  $('#recoveryTitle').textContent=update?'Choisir un nouveau mot de passe':'Mot de passe oublié ?';
  $('#recoveryHint').textContent=update?'Protégez votre compte avec un nouveau mot de passe unique.':'Recevez un lien sécurisé pour choisir un nouveau mot de passe.';
  $('#recoveryMessage').textContent='';$('#recoverySave').disabled=false;
  $('#recoveryEmail').value=$('#loginEmail').value.trim();
  $(update?'#recoveryPassword':'#recoveryEmail').focus();
}
function bindRecovery(){
  const modal=$('#recoveryModal'),message=$('#recoveryMessage');let nextRequest=0;
  $('#forgotPassword').onclick=()=>openRecovery();
  $('#recoveryCancel').onclick=()=>hideAuthPanel(modal);
  $('#recoveryLogin').onclick=()=>{if(modal.dataset.busy!=='true'){resetAuthFields(modal);showLoginPanel();}};
  $('#recoveryRequestForm').onsubmit=async e=>{
    e.preventDefault();const button=$('#recoverySend');if(button.disabled)return;
    if(!validateAuthForm(e.target))return;
    if(Date.now()<nextRequest){message.textContent='Patientez une minute avant de demander un nouveau lien.';return;}
    if(!state.supabase){message.textContent='Le service de connexion est indisponible. Réessayez dans un instant.';return;}
    button.disabled=true;button.textContent='Envoi en cours…';modal.dataset.busy='true';message.textContent='';
    try{
      const {error}=await state.supabase.auth.resetPasswordForEmail($('#recoveryEmail').value.trim(),{redirectTo:location.origin+'/?auth=recovery'});
      if(error)throw error;
      message.textContent='Si un compte correspond à cette adresse, un lien de réinitialisation a été envoyé. Vérifiez aussi les courriers indésirables.';
    }catch(error){message.textContent=authError(error);}
    finally{nextRequest=Date.now()+60000;button.disabled=false;button.textContent='Envoyer le lien';modal.dataset.busy='false';}
  };
  $('#recoveryUpdateForm').onsubmit=async e=>{
    e.preventDefault();const button=$('#recoverySave');if(button.disabled||!validateAuthForm(e.target))return;
    if(!state.supabase){message.textContent='Le service de connexion est indisponible. Réessayez dans un instant.';return;}
    button.disabled=true;button.textContent='Enregistrement…';modal.dataset.busy='true';message.textContent='';
    try{
      const {error}=await state.supabase.auth.updateUser({password:$('#recoveryPassword').value});if(error)throw error;
      resetAuthFields(modal);$('#recoveryUpdateForm').hidden=true;
      message.textContent='Votre mot de passe a été modifié. Vous pouvez maintenant vous connecter avec ce nouveau mot de passe.';
    }catch(error){message.textContent=authError(error);}
    finally{button.disabled=false;button.textContent='Enregistrer le mot de passe';modal.dataset.busy='false';}
  };
}
function hardenButtons(){document.querySelectorAll('button:not([type])').forEach(b=>b.type='button');}
let supabaseBootPromise=null;
function init(){hardenButtons();bindCreationModes();bindSongWorkflow();bindSignup();loadOccasions();loadPaymentCountries();renderNotifications();bindNavigation();$('#promptForm').onsubmit=generate;$('#generateLyricsBtn').onclick=generateAiLyrics;$('#loginCancel').onclick=()=>hideAuthPanel($('#loginModal'));$('#loginForm').onsubmit=async e=>{
  e.preventDefault();
  const form=e.currentTarget,submit=$('#loginSubmit'),message=$('#loginMessage');
  if(submit.disabled)return;
  if(message)message.textContent='';
  const email=$('#loginEmail').value.trim();
  const usePassword=$('#loginUsePassword')?.checked;
  const password=$('#loginPassword')?.value||'';
  submit.disabled=true;submit.textContent='Connexion…';form.setAttribute('aria-busy','true');
  try{
    if(!state.supabase&&supabaseBootPromise)await supabaseBootPromise;
    if(!state.supabase)throw new Error('Le service de connexion est indisponible. Actualise la page puis réessaie.');
    let result;
    if(usePassword){
      if(!password)throw new Error('Entre ton mot de passe.');
      result=await state.supabase.auth.signInWithPassword({email,password});
    }else{
      result=await state.supabase.auth.signInWithOtp({email,options:{emailRedirectTo:location.origin}});
    }
    if(result.error)throw result.error;
    if(usePassword){
      if(!result.data?.session||!result.data?.user)throw new Error('La connexion n’a pas créé de session. Réessaie ou réinitialise ton mot de passe.');
      state.user=result.data.user;
      renderAuth();
      hideAuthPanel($('#loginModal'));
      await Promise.all([loadCredits(),loadTracks()]);
      showPage('profile');
      toast('Connexion réussie. Bienvenue dans ton espace personnel.');
      if(result.data.user.app_metadata?.role==='admin')setTimeout(()=>location.href='/admin',300);
    }else{
      hideAuthPanel($('#loginModal'));
      toast('Lien de connexion envoyé par email.');
      addNotification('Connexion',`Lien de connexion envoyé à ${email}.`);
    }
  }catch(err){
    const text=authError(err);
    if(message)message.textContent=text;
    else toast(text);
  }
  finally{submit.disabled=false;submit.textContent='Continuer';form.removeAttribute('aria-busy');}
};

$('#loginUsePassword').onchange=e=>{const on=e.target.checked;$('#loginPassword').required=on;$('#loginPassword').hidden=!on;$('#loginPasswordField').hidden=!on;$('#loginPassword').value=on?'':$('#loginPassword').value;$('#loginHint').textContent=on?'Entre ton email et ton mot de passe.':'Entre ton email : nous t’enverrons un lien de connexion sécurisé.';};$('#loginPassword').hidden=false;$('#newTrackBtn').onclick=()=>{$('#resultSection').hidden=true;navigateToHash('create')};$('#languageSelect').value=state.lang;$('#songLanguageSelect').value=state.lang;$('#languageSelect').onchange=e=>{state.lang=e.target.value;localStorage.setItem('izisono_lang',state.lang);$('#songLanguageSelect').value=state.lang;$('#mobileLanguageSelect').value=state.lang;loadOccasions()};$('#songLanguageSelect').onchange=e=>{state.lang=e.target.value;localStorage.setItem('izisono_lang',state.lang);$('#languageSelect').value=state.lang};$('#notesBtn').onclick=()=>showPage('notes');$('#profileBuy').onclick=()=>showPage('notes');$('#continuePlanBtn').onclick=showPaymentPage;$('#paymentBack').onclick=()=>showPage('notes');$('#payNowBtn').onclick=()=>{if(!state.selectedPlan)return toast('Choisis un forfait.');buyPlan(state.selectedPlan)};$('#profileLibrary').onclick=()=>{navigateToHash('library')};$('#profileNotifications').onclick=()=>{$('#notificationPanel').hidden=false};$('#saveProfileBtn').onclick=saveProfile;$('#profileBack').onclick=()=>restoreMain();$('#notesBack').onclick=()=>restoreMain();$('#notificationBtn').onclick=()=>{$('#notificationPanel').hidden=!$('#notificationPanel').hidden};$('#notificationClose').onclick=()=>$('#notificationPanel').hidden=true;$('#profileLogout').onclick=async()=>{await state.supabase.auth.signOut();restoreMain();toast('Déconnexion effectuée.')};bindPromptHelpers();$('#mobileMenuBtn').onclick=()=>$('#mobileMenu').hidden=!$('#mobileMenu').hidden;$('#mobileMenuClose').onclick=()=>$('#mobileMenu').hidden=true;document.querySelectorAll('[data-mobile-nav]').forEach(b=>b.onclick=()=>goMobileNav(b.dataset.mobileNav));document.querySelectorAll('[data-bottom-nav]').forEach(b=>b.onclick=()=>goMobileNav(b.dataset.bottomNav));document.addEventListener('click',e=>{const menu=$('#mobileMenu');if(menu&&!menu.hidden&&!menu.contains(e.target)&&!$('#mobileMenuBtn').contains(e.target))menu.hidden=true;});$('#mobileLanguageSelect').value=state.lang;$('#mobileLanguageSelect').onchange=e=>{state.lang=e.target.value;localStorage.setItem('izisono_lang',state.lang);$('#languageSelect').value=state.lang;$('#songLanguageSelect').value=state.lang;loadOccasions();$('#mobileMenu').hidden=true;};}
if('serviceWorker' in navigator){
  window.addEventListener('load',()=>navigator.serviceWorker.register('/service-worker.js').catch(()=>{}));
}
document.addEventListener('DOMContentLoaded',async()=>{
  // Bind the UI immediately. A temporary Supabase/CDN failure must never make the buttons appear dead.
  try{init();renderAuth();if(location.pathname==='/auth')login();}catch(e){console.error('UI init failed',e);toast(`Erreur de chargement de l’interface : ${e?.message||e}`);return}
  try{
    supabaseBootPromise=bootSupabase();
    await supabaseBootPromise;
    renderAuth();
    loadTracks();
    loadCredits();
    applyHashNavigation();
    handlePaymentReturn();
  }catch(e){
    console.error('Supabase boot failed',e);
    toast(e.message||'Connexion au service impossible. Recharge la page.');
    renderAuth();
  }
});
