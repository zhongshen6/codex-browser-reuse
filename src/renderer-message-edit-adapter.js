// Backport the official 26.1106 allowEarlierMessages flow into the pinned
// 26.917 renderer. Keep its editors, permission handling and CLI revert path.
function replaceOnce(source, original, replacement, label) {
  if (source.split(original).length !== 2) {
    throw new Error(`Packaged message-edit ${label} signature changed`);
  }
  return source.replace(original, replacement);
}

function adaptMessageEditInitial(source) {
  // Followers must forward the flag to the window owning the CLI thread.
  let adapted = replaceOnce(source,
    'turnId:o.turnId,message:n.message,agentMode:n.agentMode',
    'turnId:o.turnId,message:n.message,allowEarlierMessages:n.allowEarlierMessages,agentMode:n.agentMode',
    'follower');
  adapted = replaceOnce(adapted,
    'p===-1||m.slice(1).some(({params:e})=>e.input.length>0)',
    'p===-1||!n.allowEarlierMessages&&m.slice(1).some(({params:e})=>e.input.length>0)',
    'history guard');
  // The new official implementation also makes image-only messages editable
  // by inserting text while retaining the original non-text input items.
  return replaceOnce(adapted,
    'u=l===-1?o.params.input:o.params.input.map',
    'u=l===-1?[{type:`text`,text:n.message,text_elements:[]},...o.params.input]:o.params.input.map',
    'text input');
}

function adaptMessageEditThread(source) {
  return replaceOnce(source,
    'turnId:t.turnId,message:n,agentMode:We',
    'turnId:t.turnId,message:n,allowEarlierMessages:!0,agentMode:We',
    'submit');
}

function adaptMessageEditTurn(source) {
  // The parent still disables editing while the conversation is running.
  // Remove only the latest-turn requirement, preserving read-only safeguards.
  return replaceOnce(source,
    'je=(C==null?!G:p.turnId!==C)||N==null||p.turnId==null||p.status===`inProgress`?void 0:async e=>{await N(p,e)}',
    'je=le||N==null||p.turnId==null||p.status===`inProgress`?void 0:async e=>{await N(p,e)}',
    'turn action');
}

module.exports = { adaptMessageEditInitial, adaptMessageEditThread, adaptMessageEditTurn };
