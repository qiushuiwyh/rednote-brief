// No page inspection is needed for an ordinary click. Keep existing work open.
export function openSearch(){
  return chrome.tabs.create({url:chrome.runtime.getURL('search.html')})
}
