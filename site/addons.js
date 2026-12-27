// Declarative manifests only. Never evaluate code from imports or other users.
const formats = ['A4 Classic Tally','A5 Half-Page','Thermal 80mm'];
const paths = {reminders:'#reports/outstanding',sales:'#more/sales',trial:'#reports/trial',diagnostics:'#tools/diagnostics'};
const examples = [
  {name:'Transport',voucher:['Vehicle No.','Tare Weight'],ledger:['Broker Name'],item:['Packing']},
  {name:'WhatsApp reminders & PDF',action:'reminders'},
  ...formats.map(format=>({name:format,format}))
];
export function validPlugin(p) {
  const label = s=>typeof s==='string' && /^[\p{L}\p{M}\d][\p{L}\p{M}\d .&_-]{0,49}$/u.test(s) && s!=='constructor';
  return !!p && label(p.name) && Object.keys(p).every(k=>['name','action','format','ledger','item','voucher'].includes(k)) &&
    (p.action===undefined || typeof p.action==='string' && Object.hasOwn(paths,p.action)) && (p.format===undefined || formats.includes(p.format)) &&
    ['ledger','item','voucher'].every(k=>p[k]===undefined || Array.isArray(p[k]) && p[k].length<=10 && p[k].every(label));
}
const record = state=>state.masters.find(m=>m.kind==='webtdl' && m.name==='Plugins');
function modules(state) {
  const list=record(state)?.data?.modules;
  return Array.isArray(list)?list.filter(m=>validPlugin(m?.plugin)):examples.map(plugin=>({plugin,enabled:false}));
}
const active = state=>modules(state).filter(m=>m.enabled).map(m=>m.plugin);
export const paper = state=>active(state).find(p=>p.format)?.format || formats[0];
export function customFields({state,h},target,values) {
  return [...new Set(active(state).flatMap(p=>p[target]||[]))].map(label=>h('label',{class:'field'},label,
    h('input',{maxlength:200,value:values[label]??'',oninput:e=>values[label]=e.target.value})));
}
export const buttons = ({state,h})=>active(state).filter(p=>p.action).map(p=>h('a',{class:'btn small',href:paths[p.action]},p.name));
export function manager({state,h,api,run,render,loadBooks}) {
  const list=modules(state), saved=record(state);
  const owner=state.user.role==='owner';
  async function save(next) {
    await api(saved?'PUT':'POST',saved?`masters/${saved.id}`:'masters',{kind:'webtdl',name:'Plugins',data:{modules:next}});
    await loadBooks(); render();
  }
  const input=h('textarea',{rows:4,value:JSON.stringify({name:'Dispatch',voucher:['Route'],action:'sales'})});
  return [h('p',{},'Web-TDL · company add-ons. One print format at a time. Disabled fields retain their data.'),
    list.map(({plugin,enabled},index)=>h('p',{},h('button',{class:'btn small',disabled:!owner,onclick:e=>run(e.target,()=>save(list.map((m,i)=>({...m,enabled:i===index?!enabled:plugin.format && m.plugin.format?false:m.enabled}))))},enabled?'Disable':'Enable'),` ${plugin.name}`)),
    owner && [h('h3',{},'Install JSON manifest'),h('input',{type:'file',accept:'.json,.js',onchange:e=>run(null,async()=>{
      const file=e.target.files[0];
      if (!file || file.size>16000) throw Error('Select a manifest up to 16 KB');
      input.value=(await file.text()).trim().replace(/^export\s+default\s+/,'').replace(/;$/,'');
    })}),input,h('button',{class:'btn',onclick:e=>run(e.target,async()=>{
      const plugin=JSON.parse(input.value);
      if (!validPlugin(plugin) || list.some(m=>m.plugin.name===plugin.name)) throw Error('Invalid or duplicate add-on');
      await save([...list,{plugin,enabled:false}]);
    })},'Install')]];
}
