import {learn} from './interest.mjs'
import {pruneSeen} from './core.mjs'
import {watchCommunityTabs} from './community.mjs'
import {openSearch} from './action.mjs'
chrome.action.onClicked.addListener(openSearch)
watchCommunityTabs()
chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'})
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if(sender.id!==chrome.runtime.id || msg?.op!=='engaged' || !sender.tab?.active || sender.frameId!==0 ||
     !/^https:\/\/www\.xiaohongshu\.com\/(?:explore|search_result|discovery\/item)\/[a-f0-9]{24}\/?(?:[?#]|$)/.test(sender.url||'') ||
     !sender.url.split(/[?#]/)[0].replace(/\/$/,'').endsWith('/'+msg.id)) return
  ;(async()=>{
    const auto=(await chrome.storage.session.get('autoTabs')).autoTabs||[]
    if(auto.includes(sender.tab.id)) return
    const {profile={},seen={},learning=true}=await chrome.storage.local.get(['profile','seen','learning'])
    if(!learning) return
    const next=learn(profile,{id:msg.id,title:msg.title,body:msg.body},'read')
    if(!next[msg.id]) return
    seen[msg.id]={when:Date.now(),level:(msg.body?1:0)|(seen[msg.id]?.level||0)}
    await chrome.storage.local.set({profile:next,seen:pruneSeen(seen)})
  })().then(()=>reply(true),()=>reply(false))
  return true
})
