// A deliberate non-save frame checks reachability without reading any pages.
let result
try {
 const response=await chrome.runtime.sendNativeMessage('org.rednotebrief.local',{type:'probe'})
 result=response?.ok===false?'本机助手可达':'响应异常'
}catch (err){result=err.message}
document.getElementById('report').textContent=result
document.title='问一圈 · '+result
