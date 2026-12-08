const demo = [
  ['Neon posle kiše','Luma Circuit','Srbija','Evropa','Srpski','Synthwave','8f55ff','ff9872'],
  ['Midnight in Shibuya','Yoru Signal','Japan','Azija','Japanski','City pop','e53961','55abf0'],
  ['Sol de Vidro','Nova Maré','Brazil','Južna Amerika','Portugalski','Elektronika','f27432','e7d85d'],
  ['Blue Hour','Static Bloom','Kanada','Severna Amerika','Engleski','Ambient','2454e0','89dadb'],
  ['Lagos After Dark','Omi Frequency','Nigerija','Afrika','Engleski','Afrobeats','3f8f6f','dfba46'],
  ['Svetla na moru','Adria Signal','Hrvatska','Evropa','Hrvatski','Downtempo','b64873','f3bba2']
].map(([title,artist,country,region,language,genre,a,b], id) => ({id:String(id), title,artist,country,region,language,genre,a,b, src:'/demo-'+id+'.wav', demo:true}));

if (typeof module === 'object') module.exports = demo;
