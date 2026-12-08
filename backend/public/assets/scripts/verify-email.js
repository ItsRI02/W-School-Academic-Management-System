'use strict';
(() => {
  const token=new URLSearchParams(location.hash.slice(1)).get('token');
  // Keep the secret out of the visible URL and browser history after reading it.
  history.replaceState(null,'',location.pathname);
  const button=document.getElementById('verifyBtn'), notice=document.getElementById('notice');
  function message(text,kind){notice.textContent=text;notice.className='notice '+kind;notice.hidden=false;}
  if(!token||!/^[A-Za-z0-9_-]{43}$/.test(token)){button.disabled=true;message('This verification link is missing or invalid. Request a new one from the signup page.','error');return;}
  button.addEventListener('click',async()=>{button.disabled=true;try{const res=await fetch('/registration/verify-email',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token})});const data=await res.json();if(!res.ok)throw new Error(data.message||'Unable to verify your email.');message(data.message,'success');button.hidden=true;}catch(e){message(e.message||'Verification failed.','error');button.disabled=false;}});
})();
