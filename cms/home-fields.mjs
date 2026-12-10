const value = (sr,en) => ({sr,en});
const text = (key,label,sr,en,max=120,level='') => ({key,label,kind:'text',initial:value(sr,en),max,level});
const body = (key,label,sr,en) => ({key,label,kind:'rich',initial:value(...[sr,en].map(copy=>({
  type:'doc',content:[{type:'paragraph',content:[{type:'text',text:copy}]}]
})))});
const image = (key,label,initial) => ({key,label,kind:'image',initial});
const toggle = (key,label) => ({key,label,kind:'flag',initial:true});
const style = (key,label,background,foreground) => ({key,label,kind:'colors',initial:{background,foreground}});
const action = (key,label,sr,en,href) => ({key,label,kind:'action',initial:{
  label:value(sr,en),href,background:'#2447df',foreground:'#ffffff'
}});
const h2 = (sr,en) => text('heading','Naslov sekcije',sr,en,110,'H2');
const h3 = (key,label,sr,en) => text(key,label,sr,en,110,'H3');
const group = (title,...fields) => ({title,fields});

export const homeSections = {
  header:{title:'Glavni meni',groups:[
    group('Naziv sajta i pristup nalogu',
      text('brand','Naziv uz logo','Synthune','Synthune',50),
      text('login','Link za prijavu','Prijava','Sign in',45),
      text('register','Dugme za registraciju','Registracija','Sign up',45),
      style('registerColors','Boje dugmeta za registraciju','#2447df','#ffffff'))
  ]},
  radio:{title:'Synthune Radio',groups:[
    group('Naslov stanice i opis',h2('Synthune Radio','Synthune Radio'),
      h3('station','Naziv stanice','Global Mix','Global Mix'),
      body('description','Opis','AI muzika iz celog kataloga, pesma za pesmom. Pokreni radio i nastavi da istražuješ.',
        'AI music from across the catalog, one track after another. Start the radio and keep exploring.')),
    group('Kontrole reprodukcije',
      text('play','Pokretanje','Pusti radio','Play radio'),
      text('pause','Reprodukcija je u toku','Pauziraj radio','Pause radio'),
      text('resume','Radio je pauziran','Nastavi radio','Resume radio'),
      text('playlist','Dodavanje u plejlistu','Dodaj u plejlistu','Add to playlist'),
      text('openTrack','Oznaka za otvaranje pesme','Otvori pesmu','Open track'),
      style('colors','Boje dugmeta za radio','#ffffff','#1737bd')),
    group('Poruke i animacije',
      text('loading','Učitavanje','Pripremamo sledeće pesme…','Finding the next tracks…',180),
      text('empty','Nema dostupnih pesama','Radio trenutno nema dostupnih pesama.','Radio has no playable tracks right now.',180),
      text('blocked','Reprodukcija traži klik','Klikni da nastaviš radio.','Click to resume the radio.',180),
      toggle('disc','Prikaži rotirajuću ploču'),toggle('orbit','Prikaži krugove oko ploče'),toggle('equalizer','Prikaži ekvilajzer'))
  ],states:{ready:'Spreman',playing:'Reprodukcija',paused:'Pauza',loading:'Učitavanje',empty:'Bez pesama',blocked:'Traži klik'}},
  discovery:{title:'Otkrij muziku',groups:[
    group('Naslov sekcije',h2('Otkrij muziku','Discover music'),
      text('featured','Naslov izbora u Hero sekciji','Izdvojeno','Featured',80),toggle('record','Prikaži animirani vinil')),
    group('Nedeljna polica',h3('weekly','Naslov police','Najslušanije ove nedelje','Most listened to this week'),
      text('weeklyMetric','Oznaka metrike','Po broju jedinstvenih slušalaca','Ranked by unique listeners',100),
      text('weeklyEmpty','Poruka bez slušanja','Još nema zabeleženih slušanja ove nedelje.','No listens have been recorded this week yet.',180)),
    group('Nove pesme',h3('latest','Naslov police','Novo na platformi Synthune','New on Synthune'),
      text('exploreNew','Link ka novim pesmama','Otkrij nove pesme','Discover new tracks',60),
      text('latestEmpty','Poruka bez novih pesama','Još nema novih pesama.','No new tracks yet.',180)),
    group('Žanrovi i autori',h3('genres','Naslov žanrova','Istraži žanrove','Browse by genre'),
      h3('artists','Naslov za autore','Autori za otkrivanje','Discover artists')),
    group('Slike kartica žanrova',image('genreImage1','Prva kartica','puls-music.jpg'),
      image('genreImage2','Druga kartica','puls-gaming.jpg'),image('genreImage3','Treća kartica','puls-art.jpg'),
      image('genreImage4','Četvrta kartica','puls-talk.jpg')),
    group('Starije pesme',h3('rediscover','Naslov police','Otkrij ponovo','Rediscover'),
      text('rediscoverEmpty','Poruka bez pesama','Još nema pesama za ponovno otkrivanje.','There are no tracks to rediscover yet.',180))
  ],states:{ready:'Primer kartica',empty:'Prazne police'}},
  award:{title:'Pesma meseca',groups:[
    group('Naslov i opis',h2('Najslušanija pesma meseca','Most listened to track of the month'),
      body('description','Uvod','Priznanje za najviše jedinstvenih slušalaca u završenom kalendarskom mesecu. Svaki slušalac računa se jednom po pesmi.',
        'This award goes to the track with the most unique listeners in the last completed calendar month. Each listener counts once per track.')),
    group('Pravila izbora',
      text('rulesTitle','Naslov pitanja','Kako se bira pesma meseca?','How is the track of the month chosen?'),
      body('rules','Objašnjenje','U izbor ulaze javno objavljene pesme autora. Slušanje sa naloga autora ne računa se za njegovu pesmu. Kod izjednačenja pesme dele priznanje. Mesec se računa po vremenu u Beogradu. Pravila važe za sve pakete.',
        'Published tracks by artists are eligible. Plays from the artist’s own account do not count toward their track. Tied tracks share the award. The calendar month follows Belgrade time. The same rules apply to all plans.')),
    group('Oznake i poruke',
      text('badge','Oznaka na pesmi','Najslušanija pesma meseca','Most listened to track of the month'),
      text('listeners','Broj slušalaca · zadrži {count}','Jedinstveni slušaoci u ovom mesecu: {count}','Unique listeners this month: {count}',150),
      text('loading','Učitavanje','Učitavanje rezultata…','Loading results…',180),
      text('empty','Nema pobednika','Za ovaj mesec nema zabeleženih slušanja pesama koje mogu da osvoje priznanje.','No eligible tracks recorded any listens for this month.',220),
      text('unavailable','Greška','Rezultat trenutno nije dostupan.','The result is temporarily unavailable.',180))
  ],states:{ready:'Primer pobednika',loading:'Učitavanje',empty:'Bez pobednika',unavailable:'Greška'}},
  catalog:{title:'Katalog',groups:[
    group('Naslov i uvod',h2('Istraži katalog','Browse the catalog'),
      body('description','Uvod','Slušanje bez naloga','Listen without an account')),
    group('Pretraga i filteri',
      text('search','Pretraga','Pretraga','Search',70),
      text('placeholder','Tekst u polju za pretragu','Pesma, autor, zemlja ili jezik','Track, artist, country, or language'),
      text('region','Region','Region','Region',55),text('allRegions','Podrazumevani region','Svi regioni','All regions',70),
      text('genre','Žanr','Žanr','Genre',55),text('allGenres','Podrazumevani žanr','Svi žanrovi','All genres',70),
      text('country','Zemlja','Zemlja','Country',55),text('allCountries','Podrazumevana zemlja','Sve zemlje','All countries',70),
      text('language','Jezik','Jezik','Language',55),text('allLanguages','Podrazumevani jezik','Svi jezici','All languages',70)),
    group('Sortiranje i miks',
      text('order','Naziv sortiranja','Redosled','Sort by',55),
      text('newest','Opcija za najnovije','Najnovije','Newest',90),
      text('weekly','Opcija za slušanja ove nedelje','Najslušanije ove nedelje','Most listened to this week',90),
      text('total','Opcija za ukupna slušanja','Najslušanije ukupno','Most listened to overall',90),
      text('mix','Tekst dugmeta za miks','Oko sveta','Around the world',65),
      style('colors','Boje dugmeta za miks','#2447df','#ffffff')),
    group('Rezultati i greške',text('one','Jedan rezultat','1 rezultat','1 result',80),
      text('many','Više rezultata · zadrži {count}','{count} rezultata','{count} results',100),
      text('empty','Nema rezultata','Nema pesama za izabrane filtere.','No tracks match the selected filters.',180),
      text('unavailable','Katalog nedostupan','Javni katalog trenutno nije dostupan.','The public catalog is currently unavailable.',180),
      text('audioError','Reprodukcija nije dostupna','Zvuk nije dostupan. Pokušaj ponovo.','Audio is unavailable. Try again.',180))
  ],states:{ready:'Primer kataloga',empty:'Bez rezultata',unavailable:'Greška'}},
  authors:{title:'Za autore',groups:[
    group('Poziv za autore',text('bannerTitle','Naslov poziva','Objavi svoju muziku','Release your music',110,'H2'),image('bannerImage','Pozadinska fotografija','puls-music.jpg')),
    group('Naslov i opis',h2('Od ideje do objave','From idea to release'),
      body('description','Uvod','Prostor za autore okuplja audio, omot i priču iza pesme. Zemlja autora i jezik pesme vode se odvojeno, pa tvoja muzika može da se pronađe po oba kriterijuma.',
        'Upload your audio, artwork, and the story behind the track. Listeners can find your music by your country or by the language of the song.')),
    group('Prvi korak',h3('step1','Naslov koraka','Dodaj pesmu i omot','Add your track and artwork'),
      body('stepCopy1','Opis koraka','Koristi fajlove za koje imaš pravo objavljivanja.','Use files you have permission to publish.')),
    group('Drugi korak',h3('step2','Naslov koraka','Unesi podatke za katalog','Fill in the track details'),
      body('stepCopy2','Opis koraka','Dodaj naslov, autorsko ime, zemlju, jezik i žanr.','Add a title, artist name, country, language, and genre.')),
    group('Treći korak',h3('step3','Naslov koraka','Pošalji na pregled','Submit for review'),
      body('stepCopy3','Opis koraka','Opiši svoj doprinos i kako si koristio AI. Pesma je javna tek posle odobrenja.',
        'Describe your contribution and how you used AI. Your track becomes public after approval.')),
    group('Dugmad',action('guest','Dugme za gosta','Napravi nalog za autore','Create an artist account','/pristup.html?mode=register'),
      action('member','Dugme za prijavljenog autora','Moje pesme','My tracks','/studio.html?view=mine'))
  ],states:{ready:'Gost',member:'Prijavljeni autor'}},
  plans:{title:'Paketi za autore',groups:[
    group('Naslov sekcije',h2('Paketi za autore','Plans for artists')),
    group('Besplatni paket',h3('free','Naziv paketa','Besplatni','Free')),
    group('Pro paket',h3('pro','Naziv paketa','Synthune Pro','Synthune Pro'),
      image('proImage','Fotografija Pro paketa','puls-access.jpg'),
      body('proStatus','Status naplate','Pro pretplata je u pripremi.','Pro subscriptions are coming later.')),
    group('Pravila paketa',body('rules','Tekst ispod paketa','Nacrti, pesme na pregledu i objavljene pesme zauzimaju prostor dok se fajlovi čuvaju. Glasanje i moderacija imaju ista pravila za oba paketa.',
      'Drafts, tracks under review, and published tracks take up space while their files are stored. Voting and moderation follow the same rules on both plans.'))
  ]},
  charts:{title:'Top-liste publike',groups:[
    group('Naslov i pravila',h2('Top-liste publike','Listener charts'),
      text('subtitle','Kratak podnaslov','Izbor publike po glasovima','Listeners’ choice by votes'),
      body('description','Objašnjenje','Prijavi se i klikni na „Glasaj“ uz pesmu u katalogu ili na top-listi. Autori ne mogu da glasaju za pesme koje su objavili. U listu ulaze glasovi dati u izabranom periodu. Isti glas ulazi u sve periode kojima pripada.',
        'Sign in and click Vote next to any eligible track in the catalog or charts. Artists cannot vote for their own tracks. Each chart includes votes cast within its time period.'),
      toggle('equalizer','Prikaži animirani ekvilajzer')),
    group('Periodi i kontrole',
      text('period','Oznaka grupe perioda','Period top-liste','Chart period',70),
      text('week','Nedeljna lista','Nedeljna','Weekly',45),text('month','Mesečna lista','Mesečna','Monthly',45),
      text('year','Godišnja lista','Godišnja','Yearly',45),
      text('find','Dugme za pronalazak pesme','Pronađi pesmu za glasanje','Find a track to vote for',80),
      text('vote','Daj glas','Glasaj','Vote',45),text('withdraw','Povuci glas','Povuci glas','Remove vote',45),
      text('signIn','Prijava za glasanje','Prijavi se za glasanje','Sign in to vote',60),
      style('colors','Boje dugmadi za glasanje','#edf0fd','#1835a8')),
    group('Rezultati i poruke',text('one','Jedan glas','glas','vote',45),text('many','Više glasova','glasova','votes',45),
      text('empty','Nema glasova','Još nema glasova za ovaj period.','There are no votes for this period yet.',180),
      text('unavailable','Top-liste nedostupne','Top-liste trenutno nisu dostupne.','Charts are currently unavailable.',180),
      text('ownTrack','Sopstvena pesma','Sopstvena pesma · glasanje nedostupno','Your track · voting unavailable',180),
      text('voteUnavailable','Glasanje nedostupno','Glasanje trenutno nije dostupno.','Voting is currently unavailable.',180),
      text('voteSaved','Glas je sačuvan','Glas je sačuvan.','Vote saved.',100),
      text('voteRemoved','Glas je povučen','Glas je povučen.','Vote removed.',100))
  ],states:{ready:'Primer top-liste',empty:'Bez glasova',unavailable:'Greška'}},
  player:{title:'Javni plejer',groups:[
    group('Oznake i pristupačnost',
      text('label','Naziv muzičkog plejera','Muzički plejer','Music player',80),
      text('radio','Bedž za radio','Radio','Radio',45),
      text('open','Otvori detalje pesme','Otvori pesmu','Open track',60),
      text('queue','Otvori red za slušanje','Red za slušanje','Play queue',60),
      text('queueEmpty','Kraj reda','Nema sledećih pesama u redu.','There are no more tracks in the queue.',100),
      text('nowPlaying','Oznaka trenutne pesme','Trenutna pesma','Current track',60),
      text('play','Pokreni','Pusti','Play',45),text('pause','Pauziraj','Pauziraj','Pause',45),
      text('prev','Prethodna pesma','Prethodna pesma','Previous track',60),
      text('next','Sledeća pesma','Sledeća pesma','Next track',60),
      text('seek','Pozicija u pesmi','Pozicija u pesmi','Playback position',60),
      text('close','Zatvori plejer','Zatvori plejer','Close player',60))
  ]}
};
