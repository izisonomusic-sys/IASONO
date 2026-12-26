import express from 'express';
import crypto from 'node:crypto';
import { requireUser, createAdminDb } from '../supabase.js';

const router = express.Router();
const PAYDUNYA_LIVE_BASE = 'https://app.paydunya.com/api/v1';
const PAYDUNYA_TEST_BASE = 'https://app.paydunya.com/sandbox-api/v1';
const PAYMENT_CURRENCY = 'XOF';
const DISPLAY_CURRENCY = 'XOF';
const PLANS = [
  { id:'discovery', name:'Découverte', price:1900, credits:4, popular:false, description:'Pour découvrir izisono et créer 2 chansons' },
  { id:'popular', name:'Populaire', price:3490, credits:10, popular:true, description:'Le meilleur équilibre pour créer régulièrement' },
  { id:'premium', name:'Premium', price:9990, credits:24, popular:false, description:'Pour les créateurs intensifs et les événements' },
];
const COUNTRIES = [
  {code:'TG',name:'Togo',currency:'XOF',currency_name:'FCFA',dial:'228'},
  {code:'BJ',name:'Bénin',currency:'XOF',currency_name:'FCFA',dial:'229'},
  {code:'BF',name:'Burkina Faso',currency:'XOF',currency_name:'FCFA',dial:'226'},
  {code:'CI',name:"Côte d’Ivoire",currency:'XOF',currency_name:'FCFA',dial:'225'},
  {code:'ML',name:'Mali',currency:'XOF',currency_name:'FCFA',dial:'223'},
  {code:'SN',name:'Sénégal',currency:'XOF',currency_name:'FCFA',dial:'221'}
];
const PAYMENT_METHODS = [
  {code:'togocel',name:'T-Money',short:'T-Money',country:'TG',icon:'📱',softpayPath:'/softpay/t-money-togo'},
  {code:'moov_tg',name:'Moov Money Togo',short:'Moov Money',country:'TG',icon:'📲',softpayPath:'/softpay/moov-togo'},
  {code:'moov_bj',name:'Moov Money Bénin',short:'Moov Money',country:'BJ',icon:'📲',softpayPath:'/softpay/moov-benin'},
  {code:'mtn_bj',name:'MTN Mobile Money',short:'MTN MoMo',country:'BJ',icon:'📱',softpayPath:'/softpay/mtn-benin'},
  {code:'celtiis_bj',name:'Celtiis Cash',short:'Celtiis Cash',country:'BJ',icon:'📱',softpayPath:'/softpay/celtiis-cash'},
  {code:'orange_bf',name:'Orange Money Burkina',short:'Orange Money',country:'BF',icon:'🟠',softpayPath:'/softpay/orange-money-burkina',requiresCode:true,codeLabel:'Code OTP Orange Money',codeHint:'Saisis le code OTP demandé par le parcours Orange Money.'},
  {code:'moov_bf',name:'Moov Money Burkina',short:'Moov Money',country:'BF',icon:'📲',softpayPath:'/softpay/moov-burkina'},
  {code:'orange_ci',name:'Orange Money Côte d’Ivoire',short:'Orange Money',country:'CI',icon:'🟠',softpayPath:'/softpay/orange-money-ci',requiresCode:true,codeLabel:'Code de paiement Orange Money',codeHint:'Compose #144*82# puis choisis l’option 2 pour obtenir ton code de paiement.'},
  {code:'mtn_ci',name:'MTN Mobile Money Côte d’Ivoire',short:'MTN MoMo',country:'CI',icon:'📱',softpayPath:'/softpay/mtn-ci'},
  {code:'moov_ci',name:'Moov Money Côte d’Ivoire',short:'Moov Money',country:'CI',icon:'📲',softpayPath:'/softpay/moov-ci'},
  {code:'wave_ci',name:'Wave Côte d’Ivoire',short:'Wave',country:'CI',icon:'🌊',softpayPath:'/softpay/wave-ci',redirect:true},
  {code:'djamo_ci',name:'Djamo Côte d’Ivoire',short:'Djamo',country:'CI',icon:'💳',softpayPath:'/softpay/djamo',redirect:true},
  {code:'orange_ml',name:'Orange Money Mali',short:'Orange Money',country:'ML',icon:'🟠',softpayPath:'/softpay/orange-money-mali'},
  {code:'moov_ml',name:'Moov Money Mali',short:'Moov Money',country:'ML',icon:'📲',softpayPath:'/softpay/moov-mali'},
  {code:'orange_sn',name:'Orange Money Sénégal',short:'Orange Money',country:'SN',icon:'🟠',softpayPath:'/softpay/new-orange-money-senegal',redirect:true},
  {code:'free_sn',name:'Free Money Sénégal',short:'Free Money',country:'SN',icon:'📱',softpayPath:'/softpay/free-money-senegal'},
  {code:'expresso_sn',name:'Expresso Sénégal',short:'Expresso',country:'SN',icon:'📱',softpayPath:'/softpay/expresso-senegal'},
  {code:'wave_sn',name:'Wave Sénégal',short:'Wave',country:'SN',icon:'🌊',softpayPath:'/softpay/wave-senegal',redirect:true},
  {code:'wizall_sn',name:'Wizall Sénégal',short:'Wizall',country:'SN',icon:'📱',softpayPath:'/softpay/wizall-money-senegal',confirmPath:'/softpay/wizall-money-senegal/confirm'},
  {code:'djamo_sn',name:'Djamo Sénégal',short:'Djamo',country:'SN',icon:'💳',softpayPath:'/softpay/djamo',redirect:true}
];

function paydunyaMode(){return String(process.env.PAYDUNYA_MODE||'live').toLowerCase()==='test'?'test':'live';}
function paydunyaBase(){return paydunyaMode()==='test'?PAYDUNYA_TEST_BASE:PAYDUNYA_LIVE_BASE;}
function requirePayDunya(){
  const master=process.env.PAYDUNYA_MASTER_KEY;
  const privateKey=process.env.PAYDUNYA_PRIVATE_KEY;
  const token=process.env.PAYDUNYA_TOKEN;
  if(!master||!privateKey||!token) throw Object.assign(new Error('paydunya_credentials_missing'),{status:500});
  return {master,privateKey,token};
}
function displayRate(){return 1;}
function displayPrice(xof){return Math.round(Number(xof));}
function publicUrl(){
  const configured=String(process.env.PUBLIC_APP_URL||process.env.CLIENT_URL||'').split(',')[0].trim();
  if(!configured)throw Object.assign(new Error('public_app_url_missing'),{status:503});
  let parsed;try{parsed=new URL(configured);}catch{throw Object.assign(new Error('public_app_url_invalid'),{status:503});}
  if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password||
    ['localhost','127.0.0.1','::1'].includes(parsed.hostname.toLowerCase())||
    (process.env.NODE_ENV==='production'&&parsed.protocol!=='https:')||
    (parsed.port&&!['80','443','8080','8443'].includes(parsed.port))){
    throw Object.assign(new Error('public_app_url_must_be_public_https'),{status:503});
  }
  return parsed.origin;
}
function adminConfig(){
  const url=String(process.env.SUPABASE_URL||'').replace(/\/$/,'');
  const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!url||!key) throw Object.assign(new Error('supabase_service_role_key_missing'),{status:500});
  return {url,key};
}
async function supabaseAdmin(path, options={}){
  const {url,key}=adminConfig();
  const r=await fetch(`${url}/rest/v1/${path}`,{...options,headers:{apikey:key,Authorization:`Bearer ${key}`,Accept:'application/json','Content-Type':'application/json',...(options.headers||{})}});
  const data=await r.json().catch(()=>null);
  if(!r.ok) throw Object.assign(new Error(data?.message||data?.hint||'supabase_admin_request_failed'),{status:r.status,payload:data});
  return data;
}
async function rpc(name,args){return supabaseAdmin(`rpc/${name}`,{method:'POST',body:JSON.stringify(args)});}
async function createPaymentTransaction({userId,paymentId,plan,method,rawPayload,status='initiated'}){
  return rpc('record_paydunya_transaction',{
    p_user_id:userId,p_payment_id:paymentId,p_plan_id:plan.id,p_amount:plan.price,
    p_currency:PAYMENT_CURRENCY,p_credits:plan.credits,p_status:status,p_method:method||null,
    p_gateway:'paydunya',p_raw_payload:rawPayload||{}
  });
}
async function paydunya(path, options={}){
  const {master,privateKey,token}=requirePayDunya();
  const r=await fetch(`${paydunyaBase()}${path}`,{
    ...options,
    headers:{
      'PAYDUNYA-MASTER-KEY':master,
      'PAYDUNYA-PRIVATE-KEY':privateKey,
      'PAYDUNYA-TOKEN':token,
      'Content-Type':'application/json',
      Accept:'application/json',
      ...(options.headers||{})
    }
  });
  const data=await r.json().catch(()=>({}));
  if(!r.ok || String(data?.response_code||'00')!=='00'){
    throw Object.assign(new Error(data?.response_text||data?.message||`PayDunya HTTP ${r.status}`),{status:r.status||502,payload:data});
  }
  return data;
}
async function paydunyaSoftPay(path, payload){
  const {master,privateKey,token}=requirePayDunya();
  const r=await fetch(`${paydunyaBase()}${path}`,{
    method:'POST',
    headers:{
      'PAYDUNYA-MASTER-KEY':master,
      'PAYDUNYA-PRIVATE-KEY':privateKey,
      'PAYDUNYA-TOKEN':token,
      'Content-Type':'application/json',
      Accept:'application/json'
    },
    body:JSON.stringify(payload),
    signal:AbortSignal.timeout(20000)
  });
  const data=await r.json().catch(()=>({}));
  if(!r.ok || data?.success===false){
    throw Object.assign(new Error(data?.message||data?.errors?.message||`PayDunya SoftPay HTTP ${r.status}`),{status:r.status||502,payload:data});
  }
  return data;
}

function saspayBase(){
  const configured=String(process.env.SASPAY_BASE_URL||'').trim();
  if(configured)return configured.replace(/\/$/,'');
  return String(process.env.SASPAY_ENVIRONMENT||'sandbox').toLowerCase()==='live'?'https://api.saspay.me/api/v1':'https://sandbox-api.saspay.me/api/v1';
}
function saspayConfigured(){return !!String(process.env.SASPAY_API_KEY||'').trim();}
function activePaymentProvider(){
  const configured=String(process.env.PAYMENT_PROVIDER||'').trim().toLowerCase();
  if(['moneroo','saspay','paydunya'].includes(configured))return configured;
  return saspayConfigured()?'saspay':'paydunya';
}
async function saspay(path,{method='GET',body,idempotencyKey}={}){
  const key=String(process.env.SASPAY_API_KEY||'').trim();
  if(!key)throw Object.assign(new Error('saspay_api_key_missing'),{status:503});
  const url=new URL(saspayBase()+(path.startsWith('/')?path:'/'+path));
  const response=await fetch(url,{method,headers:{Authorization:'Bearer '+key,Accept:'application/json','Content-Type':'application/json',...(idempotencyKey?{'Idempotency-Key':idempotencyKey}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(25000)});
  const raw=await response.text();let data={};try{data=raw?JSON.parse(raw):{};}catch{data={message:raw};}
  if(!response.ok||data?.success===false){const providerCode=data?.error?.code||data?.code||data?.error_code||null;const providerMessage=data?.error?.message||data?.message||data?.detail||null;throw Object.assign(new Error(providerMessage||`SasPay HTTP ${response.status}`),{status:response.status||502,providerCode,payload:data});}
  return data;
}
function unwrapSasPay(value){const data=value?.data&&typeof value.data==='object'?value.data:value;return data?.payment&&typeof data.payment==='object'?data.payment:data?.transaction&&typeof data.transaction==='object'?data.transaction:data;}
function sasPayNetworks(value){
  const raw=value?.data??value;
  const list=Array.isArray(raw)?raw:Array.isArray(raw?.results)?raw.results:Array.isArray(raw?.networks)?raw.networks:[];
  return list.filter(n=>n&&(n.is_active===undefined||n.is_active===true)&&(!n.status||String(n.status).toLowerCase()==='active')).map(n=>{
    const code=String(n.code||n.network_code||n.slug||n.id||'').trim();if(!code)return null;
    return {code,name:String(n.name||n.display_name||n.label||code),short:String(n.short_name||n.name||n.display_name||code),country:String(n.country||n.country_code||'').toUpperCase(),icon:'📱',requiresCode:!!n.otp_required,codeLabel:n.otp_required?'Code OTP opérateur':'',codeHint:String(n.otp_instructions||'')};
  }).filter(Boolean);
}
function normalizeSasPayPhone(value,country){
  const digits=String(value||'').replace(/\D/g,'');const dial=COUNTRIES.find(c=>c.code===country)?.dial||'';
  if(!digits||!dial)throw Object.assign(new Error('invalid_phone_number'),{status:400});
  const national=digits.startsWith(dial)?digits.slice(dial.length):digits.replace(/^0+/,'');
  if(national.length<7||national.length>12)throw Object.assign(new Error('invalid_phone_number'),{status:400});
  return '+'+dial+national;
}
async function createSasPayTransaction({userId,paymentId,plan,method,rawPayload,status='initiated'}){
  return rpc('record_paydunya_transaction',{p_user_id:userId,p_payment_id:paymentId,p_plan_id:plan.id,p_amount:plan.price,p_currency:PAYMENT_CURRENCY,p_credits:plan.credits,p_status:status,p_method:method||null,p_gateway:'saspay',p_raw_payload:rawPayload||{}});
}
async function findPaymentTransaction(paymentId){
  const rows=await supabaseAdmin('payment_transactions?payment_id=eq.'+encodeURIComponent(paymentId)+'&select=*',{method:'GET'});
  return Array.isArray(rows)?rows[0]||null:null;
}
async function findSasPayTransaction(paymentId){return findPaymentTransaction(paymentId);}
async function verifySasPayPayment(paymentId){return saspay('/payments/'+encodeURIComponent(paymentId)+'/verify/');}
async function creditSasPayPayment(paymentId,verifiedPayload=null){
  if(!paymentId)throw new Error('payment_id_missing');
  const row=await findSasPayTransaction(paymentId);
  if(!row||row.gateway!=='saspay')throw new Error('saspay_payment_record_not_found');
  const p=unwrapSasPay(verifiedPayload||await verifySasPayPayment(paymentId));
  const status=String(p.status||p.transaction_status||p.payment_status||'').toUpperCase();
  if(!['SUCCESS','SUCCESSFUL','PAID','COMPLETE','COMPLETED'].includes(status))return {credited:false,status:status.toLowerCase()||'pending',paymentId};
  if(String(p.currency||row.currency||'').toUpperCase()!==PAYMENT_CURRENCY)throw new Error('payment_currency_invalid');
  const amount=Number(p.amount??p.amounts?.requested??row.amount);
  if(!Number.isFinite(amount)||Math.round(amount)!==Number(row.amount))throw new Error('payment_amount_invalid');
  const transaction=await rpc('apply_paydunya_payment',{p_user_id:row.user_id,p_payment_id:paymentId,p_plan_id:row.plan_id,p_amount:Number(row.amount),p_currency:PAYMENT_CURRENCY,p_credits:Number(row.credits),p_status:'completed',p_method:row.method||null,p_gateway:'saspay',p_raw_payload:p});
  return transaction||{credited:false,status:'completed',paymentId};
}
async function startSasPayCheckout(user,body){
  const plan=PLANS.find(p=>p.id===body?.plan),country=String(body?.country||'TG').toUpperCase(),network=String(body?.payment_method||'').trim();
  if(!plan)throw Object.assign(new Error('invalid_plan'),{status:400});
  if(!network)throw Object.assign(new Error('invalid_payment_method_for_country'),{status:400});
  const methods=await saspay('/networks/?country='+encodeURIComponent(country));
  const selected=sasPayNetworks(methods).find(n=>n.code===network);
  if(!selected)throw Object.assign(new Error('invalid_payment_method_for_country'),{status:400});
  const extraCode=String(body?.extra_code||'').trim();
  if(selected.requiresCode&&!extraCode)throw Object.assign(new Error('payment_confirmation_code_required'),{status:400});
  const phone=normalizeSasPayPhone(body?.phone,country),email=String(user.email||'').trim();
  const fullName=(email.split('@')[0]||'Utilisateur').replace(/[^a-zA-ZÀ-ÿ0-9 _-]/g,' ').trim()||'Utilisateur';
  const nameParts=fullName.split(/\s+/),orderId=crypto.randomUUID();
  const payload={amount:Number(plan.price).toFixed(2),currency:PAYMENT_CURRENCY,country,network,description:'izisono — '+plan.name+' — '+plan.credits+' Notes',customer:{email,first_name:nameParts[0]||'Utilisateur',last_name:nameParts.slice(1).join(' ')||'IASONO',phone},...(selected.requiresCode?{otp:extraCode}:{}),metadata:{order_id:orderId,user_id:user.id,plan_id:plan.id,credits:plan.credits,product:'izisono_notes',country}};
  const response=await saspay('/payments/softpay/',{method:'POST',body:payload,idempotencyKey:orderId});
  const payment=unwrapSasPay(response),paymentId=String(payment.id||payment.payment_id||payment.transaction_id||'');
  if(!paymentId)throw Object.assign(new Error('saspay_payment_id_missing'),{status:502,payload:response});
  await createSasPayTransaction({userId:user.id,paymentId,plan,method:network,rawPayload:{provider:'saspay_softpay',order_id:orderId,country,network,response},status:'initiated'});
  const status=String(payment.status||'PENDING').toLowerCase();
  return {ok:true,payment_id:paymentId,status,pending_confirmation:!['success','paid','completed'].includes(status),message:payment.message||'Demande envoyée. Valide le paiement sur ton téléphone.',plan:{...plan,display_price:displayPrice(plan.price)},display_currency:DISPLAY_CURRENCY,payment_currency:PAYMENT_CURRENCY,payment_provider:'SasPay.me SoftPay',payment_method:network};
}

const MONEROO_METHODS=PAYMENT_METHODS.filter(m=>m.country==='TG'&&['togocel','moov_tg'].includes(m.code));
function monerooCredentials(){
  const key=String(process.env.MONEROO_API_KEY||'').trim();
  if(!key)throw Object.assign(new Error('moneroo_api_key_missing'),{status:503});
  return key;
}
function monerooWebhookSecret(){
  const secret=String(process.env.MONEROO_WEBHOOK_SECRET||'').trim();
  if(!secret)throw Object.assign(new Error('moneroo_webhook_secret_missing'),{status:503});
  return secret;
}
async function moneroo(path,{method='GET',body}={}){
  const key=monerooCredentials();
  const response=await fetch('https://api.moneroo.io'+path,{
    method,headers:{Authorization:'Bearer '+key,Accept:'application/json','Content-Type':'application/json'},
    ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)
  });
  const raw=await response.text();let data={};
  try{data=raw?JSON.parse(raw):{};}catch{data={message:raw};}
  if(!response.ok||data?.success===false)throw Object.assign(new Error(data?.message||data?.error?.message||'moneroo_request_failed'),{status:response.status||502,payload:data});
  return data;
}
function unwrapMoneroo(value){
  const data=value?.data&&typeof value.data==='object'?value.data:value;
  return data?.payment&&typeof data.payment==='object'?data.payment:data;
}
async function createMonerooTransaction({userId,paymentId,plan,method,rawPayload,status='initiated'}){
  return rpc('record_paydunya_transaction',{
    p_user_id:userId,p_payment_id:paymentId,p_plan_id:plan.id,p_amount:plan.price,
    p_currency:PAYMENT_CURRENCY,p_credits:plan.credits,p_status:status,p_method:method||null,
    p_gateway:'moneroo',p_raw_payload:rawPayload||{}
  });
}
async function verifyMonerooPayment(paymentId){
  return moneroo('/v1/payments/'+encodeURIComponent(paymentId)+'/verify');
}
async function creditMonerooPayment(paymentId,verifiedPayload=null){
  if(!paymentId)throw new Error('payment_id_missing');
  const row=await findPaymentTransaction(paymentId);
  if(!row||row.gateway!=='moneroo')throw new Error('moneroo_payment_record_not_found');
  const verified=verifiedPayload||await verifyMonerooPayment(paymentId);
  const p=unwrapMoneroo(verified);
  if(String(p.id||p.payment_id||'')!==String(paymentId))throw new Error('moneroo_payment_reference_mismatch');
  const status=String(p.status||p.payment_status||'').toLowerCase();
  if(!['success','successful','paid','completed'].includes(status)){
    const normalized=['failed','cancelled','canceled'].includes(status)?status:'pending';
    if(normalized!=='pending'){
      await createAdminDb().update('payment_transactions',{status:normalized,raw_payload:p,updated_at:new Date().toISOString()},`payment_id=eq.${encodeURIComponent(paymentId)}&gateway=eq.moneroo`,'id,status');
    }
    return {credited:false,status:normalized,paymentId};
  }
  if(String(p.currency||'').toUpperCase()!==String(row.currency||PAYMENT_CURRENCY).toUpperCase())throw new Error('payment_currency_invalid');
  const amount=Number(p.amount);
  if(!Number.isFinite(amount)||Math.round(amount)!==Number(row.amount))throw new Error('payment_amount_invalid');
  const transaction=await rpc('apply_paydunya_payment',{
    p_user_id:row.user_id,p_payment_id:paymentId,p_plan_id:row.plan_id,p_amount:Number(row.amount),
    p_currency:String(row.currency||PAYMENT_CURRENCY).toUpperCase(),p_credits:Number(row.credits),
    p_status:'completed',p_method:row.method||p.method||null,p_gateway:'moneroo',p_raw_payload:p
  });
  return transaction||{credited:false,status:'completed',paymentId};
}
async function startMonerooCheckout(user,body){
  monerooCredentials();
  monerooWebhookSecret();
  const plan=PLANS.find(p=>p.id===body?.plan);
  const country=String(body?.country||'TG').toUpperCase();
  const network=String(body?.payment_method||'').trim();
  if(!plan)throw Object.assign(new Error('invalid_plan'),{status:400});
  if(country!=='TG')throw Object.assign(new Error('moneroo_country_not_enabled'),{status:400});
  const selected=MONEROO_METHODS.find(m=>m.code===network);
  if(!selected)throw Object.assign(new Error('invalid_payment_method_for_country'),{status:400});
  const phone=normalizeSasPayPhone(body?.phone,'TG');
  const email=String(user.email||'').trim();
  if(!email)throw Object.assign(new Error('customer_email_missing'),{status:400});
  const fullName=(email.split('@')[0]||'Utilisateur').replace(/[^a-zA-ZÀ-ÿ0-9 _-]/g,' ').trim()||'Utilisateur';
  const parts=fullName.split(/\s+/),orderId=crypto.randomUUID(),url=publicUrl();
  const payload={
    amount:Number(plan.price),currency:PAYMENT_CURRENCY,
    description:'IA Sono — '+plan.name+' — '+plan.credits+' Notes',
    customer:{email,first_name:parts[0]||'Utilisateur',last_name:parts.slice(1).join(' ')||'IASONO',phone,country:'TG'},
    return_url:url+'/?payment=return',
    metadata:{order_id:orderId,user_id:user.id,plan_id:plan.id,credits:String(plan.credits),product:'iasono_notes',payment_method:network,country:'TG'},
    methods:[network],restrict_country_code:'TG'
  };
  const response=await moneroo('/v1/payments/initialize',{method:'POST',body:payload});
  const payment=unwrapMoneroo(response);
  const paymentId=String(payment.id||payment.payment_id||'').trim();
  const checkoutUrl=String(payment.checkout_url||payment.link||response?.data?.checkout_url||'').trim();
  if(!paymentId||!checkoutUrl)throw Object.assign(new Error('moneroo_checkout_response_invalid'),{status:502,payload:response});
  await createMonerooTransaction({userId:user.id,paymentId,plan,method:network,rawPayload:{provider:'moneroo_standard',order_id:orderId,response},status:'initiated'});
  return {ok:true,payment_id:paymentId,status:'initiated',pending_confirmation:true,
    message:'Ouvre la page Moneroo pour terminer ton paiement sécurisé.',
    next_action:{type:'redirect',url:checkoutUrl},plan:{...plan,display_price:displayPrice(plan.price)},
    display_currency:DISPLAY_CURRENCY,payment_currency:PAYMENT_CURRENCY,
    payment_provider:'Moneroo',payment_method:network};
}
async function reconcilePayment(paymentId){
  const row=await findPaymentTransaction(paymentId);
  if(row?.gateway==='moneroo')return creditMonerooPayment(paymentId);
  if(row?.gateway==='saspay')return creditSasPayPayment(paymentId);
  return creditFromPayment(paymentId);
}
export async function recoverPendingMonerooPayments(){
  if(activePaymentProvider()!=='moneroo'||!process.env.MONEROO_API_KEY||!process.env.MONEROO_WEBHOOK_SECRET)return;
  try{
    const db=createAdminDb();
    const rows=await db.select('payment_transactions','?select=payment_id&gateway=eq.moneroo&status=in.(initiated,pending)&limit=20&order=created_at.asc');
    for(const row of rows||[]){
      try{await creditMonerooPayment(row.payment_id);}
      catch(error){console.warn('Moneroo pending payment recovery failed',String(row.payment_id||'').slice(0,80),error.message);}
    }
  }catch(error){console.warn('Moneroo payment recovery unavailable:',error.message);}
}

function normalizePhone(value,country){
  const digits=String(value||'').replace(/\D/g,'');
  const dial=COUNTRIES.find(c=>c.code===country)?.dial||'';
  let local=digits;
  if(dial&&local.startsWith(dial)&&local.length>dial.length+5)local=local.slice(dial.length);
  // Preserve a domestic leading zero when the provider's format requires it.
  if(!/^\d{6,12}$/.test(local))throw Object.assign(new Error('invalid_phone_number'),{status:400});
  return local;
}
function softPayPayload(method,{name,email,phone,paymentId,extraCode}){
  const common={payment_token:paymentId};
  switch(method.code){
    case 'togocel': return {name_t_money:name,email_t_money:email,phone_t_money:phone,...common};
    case 'moov_tg': return {moov_togo_customer_fullname:name,moov_togo_email:email,moov_togo_customer_address:'Togo',moov_togo_phone_number:phone,...common};
    case 'moov_bj': return {moov_benin_customer_fullname:name,moov_benin_email:email,moov_benin_phone_number:phone,...common};
    case 'mtn_bj': return {mtn_benin_customer_fullname:name,mtn_benin_email:email,mtn_benin_phone_number:phone,mtn_benin_wallet_provider:'MTNBENIN',...common};
    case 'celtiis_bj': return {celtiis_cash_customer_fullname:name,celtiis_cash_customer_email:email,celtiis_cash_phone_number:phone,...common};
    case 'orange_bf': return {name_bf:name,email_bf:email,phone_bf:phone,otp_code:extraCode,...common};
    case 'moov_bf': return {moov_burkina_faso_fullName:name,moov_burkina_faso_email:email,moov_burkina_faso_phone_number:phone,moov_burkina_faso_payment_token:paymentId};
    case 'orange_ci': return {orange_money_ci_customer_fullname:name,orange_money_ci_email:email,orange_money_ci_phone_number:phone,orange_money_ci_otp:extraCode,...common};
    case 'mtn_ci': return {mtn_ci_customer_fullname:name,mtn_ci_email:email,mtn_ci_phone_number:phone,mtn_ci_wallet_provider:'MTNCI',...common};
    case 'moov_ci': return {moov_ci_customer_fullname:name,moov_ci_email:email,moov_ci_phone_number:phone,...common};
    case 'wave_ci': return {wave_ci_fullName:name,wave_ci_email:email,wave_ci_phone:phone,wave_ci_payment_token:paymentId};
    case 'djamo_ci': return {djamo_fullName:name,djamo_email:email,djamo_phone:phone,code_country:'ci',djamo_payment_token:paymentId};
    case 'orange_ml': return {orange_money_mali_customer_fullname:name,orange_money_mali_email:email,orange_money_mali_phone_number:phone,orange_money_mali_customer_address:'Mali',...common};
    case 'moov_ml': return {moov_ml_customer_fullname:name,moov_ml_email:email,moov_ml_phone_number:phone,moov_ml_customer_address:'Mali',...common};
    case 'orange_sn': return {customer_name:name,customer_email:email,phone_number:phone,invoice_token:paymentId};
    case 'free_sn': return {customer_name:name,customer_email:email,phone_number:phone,...common};
    case 'expresso_sn': return {expresso_sn_fullName:name,expresso_sn_email:email,expresso_sn_phone:phone,...common};
    case 'wave_sn': return {wave_senegal_fullName:name,wave_senegal_email:email,wave_senegal_phone:phone,wave_senegal_payment_token:paymentId};
    case 'wizall_sn': return {customer_name:name,customer_email:email,phone_number:phone,invoice_token:paymentId};
    case 'djamo_sn': return {djamo_fullName:name,djamo_email:email,djamo_phone:phone,code_country:'sn',djamo_payment_token:paymentId};
    default: throw Object.assign(new Error('softpay_method_not_supported'),{status:400});
  }
}
function verifyCallbackHash(data){
  const master=process.env.PAYDUNYA_MASTER_KEY;
  if(!master||!data?.hash)return false;
  const expected=crypto.createHash('sha512').update(master).digest('hex');
  const a=Buffer.from(String(data.hash));
  const b=Buffer.from(expected);
  return a.length===b.length&&crypto.timingSafeEqual(a,b);
}
async function fetchPayment(paymentId){
  return paydunya(`/checkout-invoice/confirm/${encodeURIComponent(paymentId)}`,{method:'GET'});
}
async function creditFromPayment(paymentId){
  if(!paymentId) throw new Error('payment_id_missing');
  const verified=await fetchPayment(paymentId);
  const p=verified?.data||verified||{};
  const custom=p.custom_data||p.customData||{};
  const userId=custom.user_id;
  const planId=custom.plan_id;
  const plan=PLANS.find(x=>x.id===planId);
  if(!userId||!plan) throw new Error('payment_metadata_invalid');
  const currency=String(p.currency||PAYMENT_CURRENCY).toUpperCase();
  if(currency!==PAYMENT_CURRENCY) throw new Error('payment_currency_invalid');
  const amount=Number(p.invoice?.total_amount||p.total_amount||0);
  if(amount < plan.price) throw new Error('payment_amount_invalid');
  const status=String(p.status||'').toLowerCase();
  if(status!=='completed') return {credited:false,status:p.status||'unknown',paymentId};
  const method=p.channel||p.method||p.customer?.phone||null;
  const transaction=await rpc('apply_paydunya_payment',{
    p_user_id:userId,p_payment_id:paymentId,p_plan_id:plan.id,p_amount:amount,
    p_currency:PAYMENT_CURRENCY,p_credits:plan.credits,p_status:'completed',p_method:method,
    p_gateway:'paydunya',p_raw_payload:p
  });
  return transaction||{credited:false,status:'completed',paymentId};
}

router.get('/countries',(_req,res)=>{const available=activePaymentProvider()==='moneroo'?COUNTRIES.filter(c=>c.code==='TG'):COUNTRIES;return res.json({countries:available.map(c=>({...c,currency_enabled:true,methods_configured:PAYMENT_METHODS.some(m=>m.country===c.code)}))});});

router.get('/plans',async(req,res)=>{
  const country=String(req.query.country||'TG').toUpperCase();
  let methods=PAYMENT_METHODS.filter(m=>m.country===country),paymentMethodsError=null;
  if(activePaymentProvider()==='moneroo'){
    methods=country==='TG'?MONEROO_METHODS:[];
  }else if(activePaymentProvider()==='saspay'){
    try{
      const response=await saspay('/networks/?country='+encodeURIComponent(country));
      methods=sasPayNetworks(response).map(n=>({...n,country}));
      if(!methods.length)paymentMethodsError='saspay_networks_empty';
    }catch(error){
      console.error('SasPay networks unavailable while loading plans:',{httpStatus:error.status||null,providerCode:error.providerCode||null,message:error.message||'unknown_error',providerResponse:error.payload?JSON.stringify({message:error.payload.message,detail:error.payload.detail,error:error.payload.error,errors:error.payload.errors,code:error.payload.code,error_code:error.payload.error_code}).slice(0,1400):null});
      methods=[];
      paymentMethodsError=error.message||'payment_methods_unavailable';
    }
  }
  // Plans are product data, not payment-provider data: never hide them when SasPay is unavailable.
  res.set('Cache-Control','no-store');
  res.json({
    currency:PAYMENT_CURRENCY,
    display_currency:DISPLAY_CURRENCY,
    display_rate:displayRate(),
    payment_provider:activePaymentProvider()==='moneroo'?'Moneroo':activePaymentProvider()==='saspay'?'SasPay.me SoftPay':'PayDunya SoftPay',
    plans:PLANS.map(p=>({...p,display_price:displayPrice(p.price)})),
    payment_methods:methods,
    ...(paymentMethodsError?{payment_methods_error:paymentMethodsError}:{})
  });
});

router.get('/methods',async(req,res)=>{
  const country=String(req.query.country||'TG').toUpperCase();
  try{
    if(activePaymentProvider()==='moneroo')return res.json({currency:PAYMENT_CURRENCY,payment_provider:'Moneroo',methods:country==='TG'?MONEROO_METHODS:[]});
    if(activePaymentProvider()==='saspay'){
      const response=await saspay('/networks/?country='+encodeURIComponent(country));
      return res.json({currency:PAYMENT_CURRENCY,payment_provider:'SasPay.me SoftPay',methods:sasPayNetworks(response).map(n=>({...n,country}))});
    }
    return res.json({currency:PAYMENT_CURRENCY,payment_provider:'PayDunya SoftPay',methods:PAYMENT_METHODS.filter(m=>m.country===country)});
  }catch(error){return res.status(error.status||502).json({error:error.message||'payment_methods_unavailable'});}
});

router.post('/checkout',async(req,res)=>{
  try{
    const {user}=await requireUser(req);
    if(activePaymentProvider()==='moneroo')return res.json(await startMonerooCheckout(user,req.body||{}));
    if(activePaymentProvider()==='saspay')return res.json(await startSasPayCheckout(user,req.body||{}));
    const plan=PLANS.find(p=>p.id===req.body?.plan);
    const country=String(req.body?.country||'TG').toUpperCase();
    const requestedMethod=String(req.body?.payment_method||'togocel');
    const selected=PAYMENT_METHODS.find(m=>m.code===requestedMethod&&m.country===country);
    if(!selected) return res.status(400).json({error:'invalid_payment_method_for_country'});
    if(!plan) return res.status(400).json({error:'invalid_plan'});
    const extraCode=String(req.body?.extra_code||'').trim();
    if(selected.requiresCode&&!extraCode) return res.status(400).json({error:'payment_confirmation_code_required'});
    const phone=normalizePhone(req.body?.phone,country);
    const url=publicUrl();
    const email=user.email||'';
    const customerName=(email.split('@')[0]||'Utilisateur').replace(/[^a-zA-ZÀ-ÿ0-9 _-]/g,' ').trim().slice(0,60)||'Utilisateur';
    const baseInvoice={
      total_amount:plan.price,
      description:`izisono — ${plan.name} — ${plan.credits} Notes`,
      customer:{name:customerName,email,phone},
      items:{item_0:{name:`Pack ${plan.name}`,quantity:1,unit_price:String(plan.price),total_price:String(plan.price),description:`${plan.credits} Notes izisono`}}
    };
    const invoicePayload={
      invoice:baseInvoice,
      store:{name:'izisono',tagline:'Studio musical IA',website_url:url},
      custom_data:{user_id:user.id,plan_id:plan.id,credits:String(plan.credits),product:'izisono_notes',payment_method:requestedMethod,country},
      actions:{
        cancel_url:`${url}/?payment=cancelled`,
        return_url:`${url}/?payment=return`,
        callback_url:`${url}/api/billing/paydunya-ipn`
      }
    };

    const invoice=await paydunya('/checkout-invoice/create',{method:'POST',body:JSON.stringify(invoicePayload)});
    const paymentId=invoice?.token||invoice?.data?.token;
    if(!paymentId) throw new Error('paydunya_payment_token_missing');

    // Persist the PayDunya token before contacting SoftPay so an ambiguous network
    // result can be reconciled instead of losing a possibly accepted payment.
    await createPaymentTransaction({userId:user.id,paymentId,plan,method:requestedMethod,rawPayload:{provider:'paydunya_softpay',invoice},status:'initiated'});

    let softpay;
    try{
      softpay=await paydunyaSoftPay(selected.softpayPath,softPayPayload(selected,{name:customerName,email,phone,paymentId,extraCode}));
      // Wizall is a documented two-step flow: the authorization code is issued
      // only after the first request, so confirmation is completed separately.
    }catch(error){
      const code=Number(error.status||0);
      const definitive=code>=400&&code<500&&![408,409,425,429].includes(code);
      try{await createPaymentTransaction({userId:user.id,paymentId,plan,method:requestedMethod,rawPayload:{provider:'paydunya_softpay',invoice,error:error.payload||error.message,ambiguous:!definitive},status:definitive?'failed':'initiated'});}catch(recordError){console.error('Failed to record SoftPay result',recordError);}
      throw Object.assign(new Error(error.message||'softpay_payment_failed'),{status:error.status||502,payload:error.payload});
    }

    let verification={credited:false,status:'pending',paymentId};
    try{verification=await creditFromPayment(paymentId);}catch(verifyError){console.warn('Initial SoftPay verification deferred',verifyError.message);}
    const status=verification?.credited?'completed':String(verification?.status||'pending').toLowerCase();
    try{
      await createPaymentTransaction({userId:user.id,paymentId,plan,method:requestedMethod,rawPayload:{invoice,softpay},status:status==='completed'?'completed':'pending'});
    }catch(recordError){console.error('SoftPay transaction recording failed',recordError);}

    res.json({
      ok:true,
      payment_id:paymentId,
      status,
      pending_confirmation:status!=='completed',
      message:softpay?.message||'Paiement lancé. Valide la demande sur ton téléphone.',
      plan:{...plan,display_price:displayPrice(plan.price)},
      display_currency:DISPLAY_CURRENCY,
      payment_currency:PAYMENT_CURRENCY,
      payment_provider:activePaymentProvider()==='moneroo'?'Moneroo':activePaymentProvider()==='saspay'?'SasPay.me SoftPay':'PayDunya SoftPay',
      payment_method:requestedMethod,
      ...(softpay?.url?{next_action:{type:'redirect',url:softpay.url}}:{}),
      ...(selected.confirmPath?{confirmation_required:true,confirmation_transaction_id:softpay?.data?.TransactionID||softpay?.data?.transaction_id||null}:{})
    });
  }catch(e){
    console.error('PayDunya SoftPay checkout failed',e);
    res.status(e.status||500).json({error:e.message||'checkout_failed',details:e.payload});
  }
});
router.post('/wizall-confirm',async(req,res)=>{
  try{
    const {user}=await requireUser(req);
    const paymentId=String(req.body?.payment_id||'').trim();
    const transactionId=String(req.body?.transaction_id||'').trim();
    const authorizationCode=String(req.body?.authorization_code||'').trim();
    if(!paymentId||!transactionId||!authorizationCode) return res.status(400).json({error:'wizall_confirmation_data_missing'});
    const verified=await fetchPayment(paymentId);
    const p=verified?.data||verified||{};
    const metadata=p.custom_data||{};
    if(metadata.user_id!==user.id||metadata.payment_method!=='wizall_sn') return res.status(403).json({error:'payment_forbidden'});
    const phone=normalizePhone(req.body?.phone,'SN');
    const confirmation=await paydunyaSoftPay('/softpay/wizall-money-senegal/confirm',{
      authorization_code:authorizationCode,phone_number:phone,transaction_id:transactionId
    });
    let result={credited:false,status:'pending',paymentId};
    try{result=await creditFromPayment(paymentId);}catch(verifyError){console.warn('Wizall verification deferred',verifyError.message);}
    res.json({ok:true,...result,confirmation_message:confirmation?.message||null});
  }catch(e){res.status(e.status||500).json({error:e.message||'wizall_confirmation_failed'});}
});

router.get('/verify/:paymentId',async(req,res)=>{
  try{
    const {user}=await requireUser(req);
    const savedPayment=await findPaymentTransaction(req.params.paymentId);
    if(savedPayment){
      if(savedPayment.user_id!==user.id)return res.status(403).json({error:'payment_forbidden'});
      if(savedPayment.gateway==='saspay')return res.json(await creditSasPayPayment(req.params.paymentId));
      if(savedPayment.gateway==='moneroo')return res.json(await creditMonerooPayment(req.params.paymentId));
    }
    const verified=await fetchPayment(req.params.paymentId);
    const p=verified?.data||verified||{};
    const meta=p.custom_data||{};
    if(meta.user_id&&meta.user_id!==user.id) return res.status(403).json({error:'payment_forbidden'});
    const result=await creditFromPayment(req.params.paymentId);
    res.json({status:p.status||'unknown',...result});
  }catch(e){res.status(e.status||500).json({error:e.message||'payment_verification_failed'});}
});


router.get('/moneroo-webhook',(_req,res)=>res.status(200).json({ok:true,service:'IA Sono',webhook:'moneroo',ready:true}));
router.post('/moneroo-webhook',(req,res)=>{
  try{
    const secret=monerooWebhookSecret();
    const signature=String(req.get('X-Moneroo-Signature')||'').trim().toLowerCase();
    const raw=req.rawBody;
    if(!Buffer.isBuffer(raw)||!/^[a-f0-9]{64}$/.test(signature))return res.status(403).send('invalid_webhook_signature');
    const expected=crypto.createHmac('sha256',secret).update(raw).digest('hex');
    const supplied=Buffer.from(signature,'hex'),wanted=Buffer.from(expected,'hex');
    if(supplied.length!==wanted.length||!crypto.timingSafeEqual(supplied,wanted))return res.status(403).send('invalid_webhook_signature');
    const body=req.body||{},event=String(body.event||'').toLowerCase(),data=body.data&&typeof body.data==='object'?body.data:{};
    const paymentId=String(data.id||data.payment_id||'').trim();
    if(!paymentId)return res.status(200).json({ok:true,ignored:true});
    res.status(200).json({ok:true,accepted:true});
    if(['payment.success','payment.initiated','payment.failed','payment.cancelled'].includes(event)){
      setImmediate(()=>creditMonerooPayment(paymentId).catch(error=>console.error('Moneroo webhook reconciliation failed',paymentId,error.message)));
    }
  }catch(error){
    console.error('Moneroo webhook failed',error);
    if(!res.headersSent)res.status(error.status===503?503:500).send('webhook_processing_failed');
  }
});

// SasPay may probe the callback URL with GET/HEAD before accepting it.
// Keep these checks public; POST remains protected by the HMAC signature.
router.get('/saspay-webhook',(_req,res)=>{
  res.set('Cache-Control','no-store');
  return res.status(200).json({ok:true,service:'IA SONO',webhook:'saspay',ready:true});
});
router.head('/saspay-webhook',(_req,res)=>res.status(200).end());
router.options('/saspay-webhook',(_req,res)=>res.status(200).end());

router.post('/saspay-webhook',async(req,res)=>{
  try{
    const body=req.body||{};
    const eventName=String(req.get('X-Webhook-Event')||body.event||'').trim();
    // SasPay's documented webhook.test event is only a connectivity test: acknowledge it
    // even if its sample payload contains an id, but never treat it as a payment.
    if(eventName==='webhook.test')return res.status(200).json({ok:true,service:'IA SONO',webhook:'saspay',test:true});
    const secret=String(process.env.SASPAY_WEBHOOK_SECRET||'').trim(),signature=String(req.get('X-Webhook-Signature')||'').toLowerCase(),timestamp=String(req.get('X-Webhook-Timestamp')||''),raw=req.rawBody;
    const eventData=body.data?.object||body.data||body.payment||body;
    const paymentId=String(eventData.payment_id||eventData.id||eventData.transaction_id||body.payment_id||'').trim();
    // SasPay's dashboard may send an unsigned connectivity probe while the webhook is being registered.
    // A probe without a payment identifier is harmless and must receive 2xx; real payment events remain HMAC-protected.
    if(!signature&&!paymentId)return res.status(200).json({ok:true,service:'IA SONO',webhook:'saspay',verified:false});
    if(!secret||!Buffer.isBuffer(raw)||!/^[0-9]+$/.test(timestamp)||!signature)return res.status(401).send('invalid_webhook_signature');
    if(Math.abs(Date.now()/1000-Number(timestamp))>300)return res.status(400).send('stale_webhook');
    const expected=crypto.createHmac('sha256',secret).update(timestamp+'.').update(raw).digest('hex'),supplied=Buffer.from(signature,'hex'),wanted=Buffer.from(expected,'hex');
    if(supplied.length!==wanted.length||!crypto.timingSafeEqual(supplied,wanted))return res.status(401).send('invalid_webhook_signature');
    if(!paymentId)return res.status(200).json({ok:true,credited:false});
    const verified=await verifySasPayPayment(paymentId),result=await creditSasPayPayment(paymentId,verified);
    return res.status(200).json({ok:true,credited:!!result.credited});
  }catch(error){console.error('SasPay webhook failed',error);return res.status(error.status||500).send('webhook_processing_failed');}
});

router.post('/paydunya-ipn',async(req,res)=>{
  try{
    const data=req.body?.data||{};
    if(!verifyCallbackHash(data)) return res.status(403).send('invalid_signature');
    const token=data?.invoice?.token||data?.token;
    const custom=data?.custom_data||{};
    const plan=PLANS.find(x=>x.id===custom.plan_id);
    if(token&&custom.user_id&&plan){
      const status=String(data.status||'').toLowerCase();
      if(status==='completed') await creditFromPayment(token);
      else await createPaymentTransaction({userId:custom.user_id,paymentId:token,plan,method:null,rawPayload:data,status:status||'pending'});
    }
    return res.status(200).send('ok');
  }catch(e){console.error('PayDunya IPN failed',e);return res.status(e.status||500).send('ipn_processing_failed');}
});

export { PLANS, PAYMENT_METHODS, creditFromPayment, reconcilePayment, DISPLAY_CURRENCY, PAYMENT_CURRENCY, displayPrice };


export default router;
