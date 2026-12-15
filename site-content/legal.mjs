import {escapeHtml as escape, homePath, policyLabels, renderPolicyLinks} from '../cms/content.mjs';

const operator = 'Megatron web';
const address = 'Radoja Domanovića 38/8, Niš';
const supportEmail = 'megatronweb80@gmail.com';
const supportPhone = '+381606554408';

const paddlePolicy = 'https://www.paddle.com/legal/refund-policy';
const paddleSupport = 'https://paddle.net/';
const commissioner = 'https://www.poverenik.rs/';

const documents = {
  en: {
    home: 'Back to Synthune', nav: 'Site policies', operator: 'Who operates Synthune',
    support: 'Support, privacy and rights reports',
    terms: [
      ['Service and plans', 'Synthune is an online platform for discovering and publishing music made with AI assistance. Listeners can stream the public catalog free of charge. Artists can create an account and submit audio, artwork and release details for moderation.', 'The Free plan includes up to 3 tracks and 150 MB of audio and artwork storage. Synthune Pro is planned at €7 per month for up to 20 tracks and 1 GB of storage. Drafts, submissions and published files count toward those limits while stored. Paid subscriptions are currently unavailable. The final price and any applicable taxes will be shown before payment.'],
      ['Publishing rights', 'Submit only material you have the right to upload and make available for public streaming. This includes the recording, composition, artwork, samples and any voice used. Disclose how AI was used. Using another person’s identifiable voice or likeness requires their express permission. Uploaders retain their rights and give Synthune permission to store and display the submitted material and stream published tracks to provide the service.'],
      ['Moderation and rights reports', 'Synthune reviews submissions before publication and can reject or remove material that violates these rules or third-party rights. To report a rights issue, contact support with the track URL, a description of the material and your relationship to the rights holder. Synthune may restrict accounts that repeatedly violate these rules.'],
      ['Billing and cancellation', `If paid subscriptions launch through Paddle, Paddle will act as Merchant of Record and handle payment, billing support and refund requests for purchases made through its checkout. Subscription renewals and cancellation instructions will be shown before purchase and in the receipt. See the <a href="/refunds.html">Refund Policy</a>. Applicable consumer rights remain available.`]
    ],
    privacy: [
      ['What we collect', 'We process the name and email you provide, a password hash for password-based accounts, and sign-in and account recovery data. When you use Google sign-in, we receive the account details needed to identify your account. We also process content you submit, including audio, artwork, profile details, release information, playlists and reports.'],
      ['Listening activity and browser storage', 'We record qualifying listens and votes to operate charts and count unique listeners. A listen is associated with an account identifier or a pseudonymous browser identifier. Published tracks, artwork and public profile details may be visible to visitors. Session cookies maintain sign-in. Browser storage remembers language and catalog preferences and stores the listener identifier.'],
      ['How we use and share data', 'We use account and submission data to provide the service, maintain accounts and moderate uploads. We use security and activity data to protect accounts, limit abuse and operate the charts. We use service providers for site hosting, database and media storage, account emails and optional Google sign-in. If Paddle checkout launches, Paddle will receive the details needed to handle the payment and billing.'],
      ['Retention and your choices', 'We keep account and content data as needed to provide the service and handle support, legal obligations and rights disputes. Browser preferences can be cleared in your browser. Where applicable, you may request access, correction, deletion, restriction or portability, or object to processing. Use the public contact above to submit a request. You may also complain to the <a href="' + commissioner + '">Serbian data protection authority</a> or another competent authority.']
    ],
    refunds: [
      ['Current availability', 'Synthune is currently available without paid subscriptions. The Free plan does not create a billing transaction.'],
      ['If checkout launches through Paddle', `Requests for Paddle purchases can be made from the link in your receipt or through <a href="${paddleSupport}">Paddle Order Support</a>. Have your transaction ID or the email used at checkout available. Paddle handles requests under its <a href="${paddlePolicy}">Refund Policy</a> and applicable consumer law. This includes any statutory right to withdraw or receive a refund. To stop future renewals, use the subscription management link in the receipt.`]
    ]
  },
  sr: {
    home: 'Nazad na Synthune', nav: 'Pravila sajta', operator: 'Ko upravlja platformom Synthune',
    support: 'Podrška, privatnost i prijava povrede prava',
    terms: [
      ['Usluga i paketi', 'Synthune je platforma za otkrivanje i objavljivanje muzike nastale uz pomoć AI. Javni katalog možeš da slušaš besplatno. Autori mogu da otvore nalog i pošalju audio, omot i podatke o pesmi na moderaciju.', 'Besplatni paket uključuje do 3 pesme i 150 MB prostora za audio i omote. Planirani Synthune Pro košta 7 € mesečno za do 20 pesama i 1 GB prostora. Nacrti, pesme na pregledu i objavljeni fajlovi zauzimaju prostor dok su sačuvani. Plaćene pretplate trenutno nisu dostupne. Konačna cena i primenljivi porezi biće prikazani pre plaćanja.'],
      ['Prava na objavljivanje', 'Šalji sadržaj za koji imaš pravo da ga postaviš i učiniš dostupnim za javno slušanje. To obuhvata snimak, kompoziciju, omot, semplove i korišćene glasove. Navedi kako je korišćen AI. Za korišćenje tuđeg prepoznatljivog glasa ili lika potrebna je izričita dozvola te osobe. Zadržavaš svoja prava, a platformi daješ dozvolu da čuva i prikazuje dostavljeni sadržaj i emituje objavljene pesme radi pružanja usluge.'],
      ['Moderacija i prijava povrede prava', 'Synthune pregleda pesme pre objave i može da odbije ili ukloni sadržaj kojim se krše ova pravila ili prava drugih. Prijavu pošalji podršci sa linkom do pesme, opisom spornog sadržaja i objašnjenjem svoje veze sa nosiocem prava. Synthune može da ograniči naloge koji više puta prekrše pravila.'],
      ['Naplata i otkazivanje', `Ako plaćene pretplate budu pokrenute preko Paddle-a, Paddle će nastupati kao formalni prodavac (Merchant of Record) i obrađivaće plaćanje, podršku za naplatu i zahteve za povraćaj za kupovine preko njegovog checkouta. Uslovi obnavljanja i uputstva za otkazivanje biće prikazani pre kupovine i u potvrdi plaćanja. Pogledaj <a href="/refunds-sr.html">politiku povraćaja novca</a>. Prava potrošača propisana zakonom ostaju na snazi.`]
    ],
    privacy: [
      ['Koje podatke obrađujemo', 'Obrađujemo ime i e-mail koje nam dostaviš, heš lozinke za naloge sa lozinkom i podatke za prijavu i oporavak naloga. Kod prijave preko Google-a dobijamo podatke potrebne da prepoznamo tvoj nalog. Obrađujemo i sadržaj koji šalješ, uključujući audio, omote, podatke profila, podatke o pesmama, liste i prijave.'],
      ['Slušanje i podaci u pregledaču', 'Beležimo slušanja koja ispunjavaju kriterijume i glasove da bismo prikazali top-liste i prebrojali jedinstvene slušaoce. Slušanje povezujemo sa identifikatorom naloga ili pseudonimnim identifikatorom pregledača. Objavljene pesme, omoti i javni podaci profila mogu biti vidljivi posetiocima. Kolačići sesije održavaju prijavu. Pregledač čuva izbor jezika, podešavanja kataloga i identifikator slušaoca.'],
      ['Kako koristimo i delimo podatke', 'Podatke o nalozima i sadržaju koristimo da pružimo uslugu, održavamo naloge i moderiramo objave. Podaci o bezbednosti i aktivnosti služe za zaštitu naloga, sprečavanje zloupotrebe i prikaz top-lista. Koristimo pružaoce usluga za hosting, bazu podataka, čuvanje medija, poruke vezane za nalog i opcionu Google prijavu. Ako se pokrene Paddle checkout, Paddle će primiti podatke potrebne za plaćanje i naplatu.'],
      ['Čuvanje i tvoja prava', 'Podatke o nalozima i sadržaju čuvamo koliko je potrebno da pružimo uslugu, odgovorimo na zahteve za podršku i rešimo zakonske obaveze ili sporove o pravima. Podešavanja pregledača možeš da obrišeš u pregledaču. Kada je primenljivo, možeš da zahtevaš pristup, ispravku, brisanje, ograničenje ili prenosivost podataka ili da podneseš prigovor na obradu. Koristi kontakt iznad za zahtev. Možeš da podneseš i pritužbu <a href="' + commissioner + '">Povereniku</a> ili drugom nadležnom organu.']
    ],
    refunds: [
      ['Trenutna dostupnost', 'Synthune je trenutno dostupan bez plaćenih pretplata. Besplatni paket ne stvara transakciju.'],
      ['Ako checkout bude pokrenut preko Paddle-a', `Za kupovine preko Paddle-a zahtev se podnosi preko linka iz potvrde o plaćanju ili preko <a href="${paddleSupport}">Paddle podrške za kupce</a>. Pripremi broj transakcije ili e-mail korišćen pri kupovini. Paddle obrađuje zahteve prema svojoj <a href="${paddlePolicy}">politici povraćaja novca</a> i važećim propisima o zaštiti potrošača. To obuhvata svako zakonsko pravo na odustanak ili povraćaj. Za otkazivanje budućih obnavljanja koristi link za upravljanje pretplatom iz potvrde o plaćanju.`]
    ]
  }
};

export function renderPolicies() {
  const pages = {};
  const contact = `<a href="mailto:${escape(supportEmail)}">${escape(supportEmail)}</a><br>
    <a href="tel:${escape(supportPhone)}">${escape(supportPhone)}</a>`;
  for (const [locale,copy] of Object.entries(documents)) {
    const suffix = locale === 'sr' ? '-sr' : '';
    const lang = locale === 'sr' ? 'sr-Latn' : 'en';
    for (const [key,title] of Object.entries(policyLabels[locale])) {
      const body = copy[key].map(([heading,...paragraphs]) =>
        `<section><h2>${heading}</h2>${paragraphs.map(p => `<p>${p}</p>`).join('')}</section>`).join('');
      const country = locale === 'sr' ? 'Srbija' : 'Serbia';
      const identity = `<p><strong>${escape(operator)}</strong><br>${escape(address)}, ${country}</p>
        <p>${copy.support}<br>${contact}</p>`;
      pages[`${key}${suffix}.html`] = `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)} — Synthune</title><link rel="icon" href="/synthune-icon-daylight.png">
<link rel="stylesheet" href="/fonts/typography.css"><link rel="stylesheet" href="/policies.css">
<link rel="alternate" href="/${key}.html" hreflang="en"><link rel="alternate" href="/${key}-sr.html" hreflang="sr-Latn">
</head><body><header><a href="${homePath(locale)}">← ${copy.home}</a><a href="/${key}${suffix ? '' : '-sr'}.html" lang="${suffix ? 'en' : 'sr-Latn'}">${suffix ? 'English' : 'Srpski'}</a></header>
<main><h1>${escape(title)}</h1><section><h2>${copy.operator}</h2>${identity}</section>${body}</main>
<footer><nav aria-label="${copy.nav}">${renderPolicyLinks(locale)}</nav><a href="${homePath(locale)}#paketi">${locale === 'sr' ? 'Paketi za autore' : 'Artist plans'}</a></footer></body></html>`;
    }
  }
  return pages;
}
