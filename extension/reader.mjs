// Chrome serializes this function. It must not depend on module scope.
export function readPage() {
  const site = u => ['https://www.xiaohongshu.com','https://xiaohongshu.com'].includes(u.origin)
  if (!site(location)) return {error:'请在小红书网页版操作。'}
  const idFor = href => {
    try {
      const u = new URL(href, location.href)
      if (site(u)) return u.pathname.match(/^\/(?:explore|search_result|discovery\/item)\/([0-9a-f]{24})\/?$/i)?.[1].toLowerCase()
    } catch { /* ignore malformed links */ }
  }
  const visible = el => {
    if (!el || !el.getClientRects().length || el.closest('[hidden],[aria-hidden="true"]')) return false
    return el.checkVisibility ? el.checkVisibility({opacityProperty:true,visibilityProperty:true}) :
      getComputedStyle(el).visibility === 'visible'
  }
  const first = (root,selector) => [...root.querySelectorAll(selector)].find(visible)
  const txt = (root,sel) => first(root,sel)?.innerText?.trim() || ''
  // Avoid modal backdrops. Never scan account settings, messages or user profiles.
  if (first(document,'.login-container, .login-modal, .login-wrapper, .login-mask, #login-container, .verify-container')) {
    return {error:'页面有登录或验证提示。请自行处理后再读取。'}
  }
  const id = idFor(location.href)
  if (id) {
    const title = txt(document,'#detail-title, .note-content .title')
    const body = txt(document,'#detail-desc, .note-content .desc, .note-content .note-text')
    const author = txt(document,'#noteContainer .author-wrapper .name, #noteContainer .author-wrapper .username, .note-container .author-wrapper .username, .note-detail-mask .author .username, .note-scroller .author .name')
    if (!body && !title && !first(document,'#noteContainer .xhs-slider-container img')) return {error:'尚未读到详情。请等页面加载，或用截图补充。'}
    return {kind:'detail', items:[{id, title, author, body:body.slice(0,2200), opened:true}]}
  }
  if (!/^\/(?:explore|search_result)?\/?$/.test(location.pathname) ||
      first(document,'.note-detail-mask, #detail-desc, #detail-title')) {
    return {error:'请打开推荐页、搜索结果或一篇图文笔记。'}
  }
  const items = []
  for (const card of document.querySelectorAll('section.note-item, .feeds-container .note-item, .feed-container .note-item')) {
    if (!visible(card) || first(card,'.ad-tag,.advertisement-tag,.sponsor-tag')) continue
    const id = [...card.querySelectorAll('a[href]')].map(a => idFor(a.href)).find(Boolean)
    if (!id) continue
    const title = txt(card,'.footer .title, .title, .note-title')
    const author = txt(card,'.author-wrapper .name, .footer .name, .author .name, .author .nickname, .author .username')
    // Some image-only notes have an author and no title. Preserve that uncertainty.
    items.push({id,title,author,body:'',opened:false})
    if (items.length >= 100) break
  }
  if (!items.length) return {error:'没找到已加载的笔记卡片。可等页面加载后重试，或用截图。'}
  return {kind:'feed',items}
}

// Executed only when the reader clicks a title. Keep any access parameters on-site.
export function locateCard(id) {
  if (!['https://www.xiaohongshu.com','https://xiaohongshu.com'].includes(location.origin) ||
      !/^\/(?:explore|search_result)?\/?$/.test(location.pathname)) return false
  for (const card of document.querySelectorAll('section.note-item, .feeds-container .note-item, .feed-container .note-item')) {
    if (!card.getClientRects().length) continue
    for (const a of card.querySelectorAll('a[href]')) {
      const match = a.pathname?.match(/^\/(?:explore|search_result|discovery\/item)\/([0-9a-f]{24})\/?$/i)
      if (a.origin!==location.origin || !match || match[1].toLowerCase()!==id) continue
      card.scrollIntoView({block:'center',behavior:'instant'})
      card.animate([{outline:'4px solid #008463'},{outline:'4px solid #008463'},{outline:'4px solid transparent'}],{duration:3300})
      return true
    }
  }
  return false
}
