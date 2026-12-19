// The guide is optional. It never sends a query, picks sources or stores a visit.
export function setupGuide({ext,demo}){
  const $=id=>document.getElementById(id)
  const dialog=$('guide'),nav=[...dialog.querySelectorAll('[data-guide]')]
  const section=()=>nav.find(b=>'#'+b.dataset.guide===location.hash)
  let previous='',installPrompt
  function open(selected=nav[0]){
    if($('compose').hidden||$('guideButton').disabled)return
    for(const tab of nav){
      const show=selected===tab
      tab.setAttribute('aria-pressed',String(show))
      $(tab.getAttribute('aria-controls')).hidden=!show
    }
    if(!dialog.open){
      previous=section()?'':location.hash
      $('guideTry').hidden=ext||!!$('topic').value.trim()||!$('setup').hidden
      $('guideWebLink').hidden=!ext
      dialog.showModal()
      dialog.scrollTop=0
    }
    history.replaceState(null,'','#'+selected.dataset.guide)
  }
  function close(){
    if(section())history.replaceState(null,'',location.pathname+location.search+previous)
    dialog.close()
  }
  nav.forEach(b=>b.onclick=()=>open(b))
  $('guideButton').onclick=()=>open()
  $('closeGuide').onclick=close
  dialog.oncancel=e=>{e.preventDefault();close()}
  $('guideStart').onclick=()=>{close();$('topic').focus()}
  $('guideTry').onclick=()=>{
    close()
    if(!$('topic').value.trim()){
      $('topic').value='KV Cache 是什么？'
      $('topic').dispatchEvent(new Event('input'))
    }
    $('topic').focus()
  }
  $('guideDemo').onclick=()=>{close();demo()}
  if(ext&&/^[a-p]{32}$/.test(chrome.runtime.id)){
    $('shortcutTip').hidden=false
    $('copyShortcut').onclick=async()=>{
      const command='./mac/create-shortcut.command --extension-id '+chrome.runtime.id
      try{
        await navigator.clipboard.writeText(command)
        $('copyShortcut').textContent='已复制'
      }catch{
        $('shortcutText').textContent=command
        $('shortcutText').hidden=false
        $('copyShortcut').hidden=true
      }
    }
  }
  if(!ext&&location.protocol==='https:'){
    addEventListener('beforeinstallprompt',e=>{
      e.preventDefault()
      installPrompt=e
      $('installWeb').hidden=false
    })
    $('installWeb').onclick=async()=>{
      if(!installPrompt)return
      const event=installPrompt
      installPrompt=null
      $('installWeb').hidden=true
      try{await event.prompt()}catch{/* Browser menu instructions remain visible. */}
    }
    addEventListener('appinstalled',()=>{installPrompt=null;$('installWeb').hidden=true})
  }
  return {open,fromHash(){const tab=section();if(tab)open(tab)}}
}
