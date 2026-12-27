// A short-lived access token belongs to this page and company only, never to a backup.
let connection;
const current = s => connection?.company === s.companyId && connection.user === s.user ? connection : null;
export function settings({state, h, run, render, toast}) {
  if (state.user.role !== 'owner') return 'Owner only';
  const config = current(state);
  const mode = h('select', {value: config?.mode || 'Test'}, ['Test','Production'].map(m => h('option', {}, m)));
  const url = h('input', {type:'url', placeholder:'https://…', value:config?.url || ''});
  const token = h('input', {type:'password', autocomplete:'off'});
  return [h('p', {}, `Custom REST Webhook · ${config?.mode || 'Free Mode'}`),
    h('p', {}, 'Use a trusted CORS-enabled GSP adapter and a short-lived bearer token. Use separate test and production URLs. Reload clears access.'),
    [['Mode',mode],['GSP webhook URL',url],['Access token',token]].map(([label,node]) => h('label',{class:'field'}, label,node)),
    h('button',{class:'btn primary',onclick:e=>run(e.target,async()=>{
      const endpoint = new URL(url.value);
      if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || !token.value.trim()) throw Error('Use HTTPS without embedded credentials or query and enter token.');
      if (!confirm(`Send ${state.company} invoices to ${endpoint.href} in ${mode.value} mode?`)) return;
      connection = {company:state.companyId, user:state.user, url:endpoint.href, mode:mode.value, token:token.value.trim()};
      render(); toast('Connected for this page.');
    })}, 'Use connector'), h('button',{class:'btn',onclick:()=>{connection=null;render();}},'Free Mode')];
}

export function responseFields(input, road) {
  const r = input?.data ?? input?.result ?? input;
  if (!r || input.success === false || input.error || String(input.status) === '0') throw Error('Unsuccessful response');
  const digits = (value,re) => {
    if (!['string','number'].includes(typeof value) || !re.test(String(value)) || (typeof value==='number' && !Number.isSafeInteger(value))) throw Error('Check EWB / acknowledgement number');
    return String(value);
  };
  if (road) {
    const ewayValid = r.validUpto ?? r.ValidUpto ?? r.EwbValidTill ?? r.ewayValid;
    if (typeof ewayValid !== 'string' || !/\d{1,4}[-/]\d\d[-/]\d{2,4}/.test(ewayValid) || ewayValid.length>50) throw Error('Check EWB validity');
    return {ewayNo:digits(r.ewayBillNo ?? r.EwbNo ?? r.ewayNo,/^\d{12}$/), ewayValid};
  }
  const irn = r.Irn ?? r.irn, signedQr = r.SignedQRCode ?? r.signedQr;
  if (typeof irn !== 'string' || !/^[a-f0-9]{64}$/i.test(irn) || typeof signedQr !== 'string' || !signedQr.trim() || signedQr.length>2953) throw Error('Check IRN and signed QR');
  return {irn,ackNo:digits(r.AckNo ?? r.ackNo,/^\d{15,16}$/),signedQr};
}

export function statutory(ui,v,make,json,readText) {
  const {state,h,run,api,render,loadBooks,toast}=ui;
  if (v.invoice.kind!=='sales' || !state.vouchers.some(row=>row.id===v.id) || state.user.role!=='owner') return null;
  const config=current(state), company=state.companyId;
  const transport={};
  const result=h('textarea',{rows:3,placeholder:'Paste portal response JSON'});
  const fields=['transporter','vehicle','distance'].map((key,i)=>{
    transport[key]=h('input',{value:v.meta?.[key]||''});
    return h('label',{class:'field'},['Transporter ID','Vehicle No.','Distance (km)'][i],transport[key]);
  });
  let busy=false;
  function action(label,road,manual=false) {
    if (v.meta?.[road?'ewayNo':'irn']) return null;
    const kind=road?'eway':'einvoice';
    return h('button',{class:'btn small',onclick:e=>run(e.target,async()=>{
      if (busy) return;
      busy=true;
      try {
        const extra=road?Object.fromEntries(Object.entries(transport).map(([k,node])=>[k,node.value.trim().toUpperCase()])):{};
        let raw;
        if (manual) {
          raw=JSON.parse(result.value);
          if (!confirm(`Verify response belongs to ${v.invoice.party.name}, ${v.date}, #${v.meta?.voucherNo || v.number}. Save?`)) return;
        } else {
          const payload=make[+road]({...v,meta:{...v.meta,...extra}});
          if (!config) {
            json(`${kind}-${v.number}.json`,payload);
            window.open(road?'https://ewaybillgst.gov.in/':'https://einvoice1.gst.gov.in/','_blank','noopener,noreferrer');
            return;
          }
          const res=await fetch(config.url,{method:'POST',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(30000),
            headers:{'Content-Type':'application/json',Authorization:`Bearer ${config.token}`,'Idempotency-Key':`${config.mode}-${v.id}-${kind}`},
            body:JSON.stringify({mode:config.mode,kind,payload})});
          if (!res.ok) throw Error(`GSP ${res.status}: reconcile before retry`);
          raw=await res.json();
          if (config.mode==='Production') result.value=JSON.stringify(raw);
        }
        const data=responseFields(raw,road);
        if (!manual && config.mode==='Test') return toast(`Test ${data.irn || data.ewayNo} — not posted`);
        if (state.companyId!==company || localStorage.getItem('company') && localStorage.getItem('company')!==company) throw Error('Company changed');
        await api('PUT',`meta/${v.id}`,{...extra,...data});
        await loadBooks(); render(); toast('Statutory response saved');
      } finally {busy=false;}
    })},label);
  }
  const prefix=config?(config.mode==='Test'?'Test':'Generate Live'):'Portal Assist';
  return h('div',{class:'filters'}, h('div',{class:'row'},fields),
    action(`${prefix} e-Invoice`,false),action(`${prefix} e-Way Bill`,true),
    h('details',{},h('summary',{},'Import NIC response'),result,h('input',{type:'file',accept:'.json',onchange:e=>run(null,async()=>{result.value=await readText(e.target.files[0]);})}),
      action('Save IRN',false,true),action('Save EWB',true,true)));
}
