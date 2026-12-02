const $=s=>document.querySelector(s);
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const show=id=>{for(const x of ['loading','login','sent','noaccess','pick','consent'])$('#'+x).classList.toggle('hide',x!==id)};
(async()=>{
  try{
    const me=await Vaad.whoami();
    if(!me){show('login');return}
    // whoever has access agrees to the terms and the privacy policy first (once for each version of the texts)
    if(!me.consented&&(me.isSuper||me.isManager||me.memberships.length)){show('consent');return}
    if(me.isSuper&&!me.building)return Vaad.go('platform.html');
    if(me.memberships.length>1&&!me.building){$('#pickList').innerHTML=me.memberships.map(m=>`<button class="g" data-b="${m.id}">${esc(m.name)}<br><small>${m.roles.map(r=>Vaad.ROLE_LABEL[r]).join(', ')}</small></button>`).join('');show('pick');return}
    // the super user lands on the page of all buildings unless he already opened one in this session; everyone else on his building
    if(me.building)return Vaad.go('app.html');
    $('#naEmail').textContent=me.email;show('noaccess');
  }catch(e){show('login');$('#error').textContent=e.message}
})();
$('#login').onsubmit=async e=>{e.preventDefault();$('#error').textContent='';
  try{await Vaad.signIn($('#email').value.trim());$('#sentTo').textContent=$('#email').value.trim();show('sent')}catch(err){$('#error').textContent=err.message}};
$('#sent').onsubmit=async e=>{e.preventDefault();$('#error').textContent='';
  try{await Vaad.verifyCode($('#email').value.trim(),$('#code').value.trim());location.reload()}catch(err){$('#error').textContent='הקוד שגוי או שפג תוקפו. בקשו קוד חדש.'}};
$('#pickList').onclick=e=>{const b=e.target.closest('[data-b]')?.dataset.b;if(b){Vaad.choose(b);location.reload()}};
$('#again').onclick=()=>show('login');
$('#consent').onsubmit=async e=>{e.preventDefault();$('#error').textContent='';
  try{await Vaad.acceptTerms();location.reload()}catch(err){$('#error').textContent=err.message}};
$('#decline').onclick=()=>Vaad.signOut();
$('#out').onclick=()=>Vaad.signOut();
