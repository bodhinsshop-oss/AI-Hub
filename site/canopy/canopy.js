'use strict';
(() => {
  const $ = (s,host=document) => host.querySelector(s);
  const all = (s,host=document) => Array.from(host.querySelectorAll(s));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const mast = $('.mast');
  const toggle = $('.nav-switch');
  function menu(open) {
    mast.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
  }
  toggle.addEventListener('click',()=>menu(!mast.classList.contains('open')));
  document.addEventListener('click',e=>{
    if (!mast.contains(e.target) || e.target.closest('nav a')) menu(false);
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && mast.classList.contains('open')){menu(false);toggle.focus();}
  });
  mast.addEventListener('focusout', e=>{
    if (e.relatedTarget && !mast.contains(e.relatedTarget)) menu(false);
  });
  if(!$('.stage')) {
    const links=all('.toc a');
    const sections=links.map(link=>document.querySelector(link.hash));
    let active=-1;
    function position() {
      let next=sections.findLastIndex(section=>section.getBoundingClientRect().top < 155);
      if(window.scrollY+window.innerHeight >= document.documentElement.scrollHeight - 5) next=links.length-1;
      if(active===next) return;
      if(active>=0) links[active].removeAttribute('aria-current');
      if(next>=0) links[next].setAttribute('aria-current','location');
      active=next;
    }
    if(links.length && typeof sections.findLastIndex==='function'){
      position();
      window.addEventListener('scroll',position,{passive:true});
      window.addEventListener('resize',position,{passive:true});
    }
    return;
  }

  // Draw a handful of independently drifting points over the still sky.
  // Only run frames while the hero is on screen. Never access the microphone.
  const hero=$('.hero'), canvas=$('.air'), ctx=canvas.getContext('2d');
  if(ctx) {
    let width=0,height=0,handle=0,last=0,visible=false;
    const dots=Array.from({length:82},(_,i)=>({
      x:(i*.6180339887)%1,y:(i*.7320508076+.187)%1,
      size:i%11===0?1.35:.5+(i%5)*.14,phase:i*1.3
    }));
    const aim={x:0,y:0},pointer={x:0,y:0};
    function size(){
      const dpr=Math.min(window.devicePixelRatio||1,2);
      width=hero.clientWidth;height=hero.clientHeight;
      canvas.width=width*dpr;canvas.height=height*dpr;ctx.setTransform(dpr,0,0,dpr,0,0);
    }
    function draw(t) {
      handle=requestAnimationFrame(draw);
      if(t-last<32)return;
      last=t;
      pointer.x+=(aim.x-pointer.x)*.05;pointer.y+=(aim.y-pointer.y)*.05;
      ctx.clearRect(0,0,width,height);
      const seconds=t/1000;
      for(const d of dots){
        const x=d.x*width+(pointer.x*12+Math.sin(seconds*.13+d.phase)*6)*d.size;
        const y=d.y*height*.73+(pointer.y*10+Math.cos(seconds*.14+d.phase)*7)*d.size;
        const opacity=(.33+.14*Math.sin(seconds*.76+d.phase))*(1-d.y*.65);
        ctx.fillStyle='rgba(237,229,255,'+opacity+')';
        ctx.beginPath();ctx.arc(x,y,d.size,0,Math.PI*2);ctx.fill();
      }
      const f=(seconds%11)/2.15;
      if(f<1){
        const x=width*(.32+f*.5),y=height*(.035+f*.225);
        const grad=ctx.createLinearGradient(x-width*.088,y-height*.04,x,y);
        grad.addColorStop(0,'#e8dfff00');
        grad.addColorStop(1,'rgba(240,228,255,'+(.58*Math.sin(f*Math.PI))+')');
        ctx.strokeStyle=grad;ctx.lineWidth=1;ctx.beginPath();
        ctx.moveTo(x-width*.088,y-height*.04);ctx.lineTo(x,y);ctx.stroke();
      }
    }
    function animate(){
      cancelAnimationFrame(handle);
      if(visible && !reduced.matches && !document.hidden){size();handle=requestAnimationFrame(draw);}
    }
    hero.addEventListener('pointermove',e=>{aim.x=e.clientX/width-.5;aim.y=e.clientY/height-.5;},{passive:true});
    new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;animate()}).observe(hero);
    window.addEventListener('resize',size,{passive:true});
    document.addEventListener('visibilitychange',animate);
    reduced.addEventListener('change',animate);
  }

  const stage=$('.stage'), tip=$('.point span'), pointer=$('.point');
  const play=$('#play'), item=$('#item'), units=$('#units');
  const modes={
    fill:{
      request:'Fill in the packing slip from this order.',
      caption:'Canopy copies the item and quantity into the form. You review the result.',
      frames:[
        [800,0,40,45,''],[1300,1,38,65,'Reading'],
        [1500,2,61,34,'Typing'],[1450,3,61,60,'Typing'],
        [1350,4,64,79,'Review'],[2300,6,68,80,'']
      ]
    },
    mark:{
      request:'Circle the quantity on the order card.',
      caption:'Canopy draws a temporary mark over the quantity. The order stays the same.',
      frames:[[800,0,48,40,''],[1350,1,22,34,'Looking'],[900,2,41,62,'Marking'],[3400,4,43,81,'26 units']]
    },
    read:{
      request:'Which item is this, and how many units?',
      caption:'Canopy reads the selected window and shows its answer beside the pointer.',
      frames:[[800,0,40,42,''],[1250,1,33,60,'Reading'],[1400,2,36,78,'Reading'],[3000,3,42,55,'Willow, 26 units.']]
    }
  };
  let mode='fill', index=0, elapsed=0, last=0, timer=0, inView=false, paused=reduced.matches;
  function paint() {
    const [duration,step,x,y,text]=modes[mode].frames[index];
    stage.dataset.mode=mode;stage.dataset.step=String(step);
    pointer.style.left=x+'%';pointer.style.top=y+'%';tip.textContent=text;
    const portion=Math.min(1,Math.max(0,(elapsed/duration-.36)*2.5));
    const fill=mode==='fill';
    item.textContent=fill&&step>=2?'Willow'.slice(0,step===2?Math.round(6*portion):6):'';
    units.textContent=fill&&step>=3?'26'.slice(0,step===3?Math.round(2*portion):2):'';
    item.classList.toggle('focused',fill&&step===2);
    units.classList.toggle('focused',fill&&step===3);
    $('#bar-state').textContent=step===6?'Done':'Window only';
  }
  function tick(){
    let t=performance.now();
    elapsed+=Math.min(t-last,160);last=t;
    const frames=modes[mode].frames;
    if(elapsed>=frames[index][0]){index=(index+1)%frames.length;elapsed=0;}
    paint();
    timer=setTimeout(tick,70);
  }
  function sync(){
    clearTimeout(timer);
    const active=inView&&!paused&&!document.hidden;
    stage.classList.toggle('running',active);
    play.classList.toggle('paused',paused);
    play.setAttribute('aria-label',paused?'Play example':'Pause example');
    $('.play-label').textContent=paused?'Play':'Pause';
    if(active){last=performance.now();timer=setTimeout(tick,70);}
  }
  function select(key){
    mode=key;index=paused?modes[key].frames.length-1:0;elapsed=0;
    $('#request').textContent=modes[key].request;$('#example-text').textContent=modes[key].caption;
    for(const btn of all('.scenario button'))btn.setAttribute('aria-pressed',String(btn.dataset.mode===key));
    paint();sync();
  }
  for(const btn of all('.scenario button')){
    btn.addEventListener('click',()=>select(btn.dataset.mode));
  }
  play.addEventListener('click',()=>{
    paused=!paused;
    if(!paused&&index===modes[mode].frames.length-1){index=0;elapsed=0;paint();}
    sync();
  });
  new IntersectionObserver(([entry])=>{inView=entry.isIntersecting;sync();},{threshold:.18}).observe(stage);
  document.addEventListener('visibilitychange',sync);
  reduced.addEventListener('change',()=>{paused=reduced.matches;select(mode);});
  select('fill');
  for(const btn of all('.switch button')){
    btn.addEventListener('click',()=>{
      $('.scope').dataset.scope=btn.dataset.scope;
      for(const b of all('.switch button'))b.setAttribute('aria-pressed',String(b===btn));
      $('.scope-note').textContent=btn.dataset.scope==='screen'?'The example capture now includes both windows.':'Only the Notes window is in the example capture.';
    });
  }
})();
