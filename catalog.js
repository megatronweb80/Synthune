const demo = [
  ['Neon posle kiše','Luma Circuit','Srbija','Evropa','Srpski','Synthwave','8f55ff','ff9872'],
  ['Midnight in Shibuya','Yoru Signal','Japan','Azija','Japanski','City pop','e53961','55abf0'],
  ['Sol de Vidro','Nova Maré','Brazil','Južna Amerika','Portugalski','Elektronika','f27432','e7d85d'],
  ['Blue Hour','Static Bloom','Kanada','Severna Amerika','Engleski','Ambient','2454e0','89dadb'],
  ['Lagos After Dark','Omi Frequency','Nigerija','Afrika','Engleski','Afrobeats','3f8f6f','dfba46'],
  ['Svetla na moru','Adria Signal','Hrvatska','Evropa','Hrvatski','Downtempo','b64873','f3bba2']
].map(([title,artist,country,region,language,genre,a,b], id) => ({id:String(id), title,artist,country,region,language,genre,a,b, src:'demo-'+id+'.wav', demo:true}));

const demoReleaseDates = ['2026-11-20', '2026-09-14', '2026-11-22', '2026-07-03', '2026-10-02', '2026-08-21'];
const authorUrl = id => 'index.html?autor=' + encodeURIComponent(id);
const trackUrl = id => 'index.html?pesma=' + encodeURIComponent(id);

async function saveFollowing(author, selected) {
  const response = await fetch('/api/following', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({author, selected})
  });
  return {response, result: await response.json()};
}

async function saveVote(track, selected) {
  const response = await fetch('/api/votes', {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({track, selected})
  });
  const result = await response.json();
  return {response, result};
}
