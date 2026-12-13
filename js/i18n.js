// Words on screen and spoken prompts. Since 1.4 the screens are Georgian only. Since 1.5.3 the voice is the
// recorded Georgian clips (js/voice.js, audio/ka/); since 1.5.4 the driver can choose English instead, and the
// English sentences below are what the phone's English voice says (also for a Georgian clip that is missing).
// The English screen text and the Russian and Georgian sentences are kept for the tests and for later.

const km = (m, unitM, unitKm) => (m < 950 ? `${Math.max(0, Math.round(m / 10) * 10)} ${unitM}` : `${(m / 1000).toFixed(1)} ${unitKm}`);

export const STR = {
  en: {
    appName: 'STS NAV',
    routes: 'Routes',                                  // 1.24
    dayNumber: (n) => `Day ${n}`,
    loadingDay: (n) => `Loading Day ${n}…`,
    dayLoadError: (n) => `Could not load Day ${n}. Check your connection and try again.`,
    start: 'Start navigation',
    continueNav: 'Continue',
    restart: 'Start again',
    restartConfirm: 'Start again from the beginning? Today\'s progress and missed list on this phone will be cleared.',
    preview: 'Check the turns',
    loading: 'Reading the route…',
    loadingMap: 'Loading the street map…',
    notMatched: 'Outside the street map: arrows only, no street names',
    progress: (d, t, p) => `${d} / ${t} km · ${p}%`,
    donePct: (p) => `${p}% driven`,     // 1.23
    stopLast: 'Where the last car stopped', stopOwn: 'Where this phone stopped',
    restartDriven: (d) => `Start again from the beginning? This route has already been driven up to km ${d}.`,
    missedSummary: (n, m) => (n ? `${n} missed ${n === 1 ? 'stretch' : 'stretches'}\u00a0·\u00a0${m}` : 'Nothing missed so far'),
    dist: (m) => km(m, 'm', 'km'),
    kind: {
      left: 'Turn left', right: 'Turn right', 'slight-left': 'Bear left', 'slight-right': 'Bear right',
      'sharp-left': 'Sharp left', 'sharp-right': 'Sharp right', 'keep-left': 'Keep left', 'keep-right': 'Keep right',
      straight: 'Go straight on', uturn: 'Make a U-turn', arrive: 'End of the route', rejoin: 'Back onto the route',
      roundabout: (n) => `Roundabout: exit ${n}`,
    },
    uturnEnd: 'U-turn at the dead end',
    waitingGps: 'Waiting for GPS…',
    offRoute: 'Off route: follow the orange line',
    toStart: 'Drive to the start of the route',
    toResume: 'Drive back to where you stopped',
    toNext: 'Drive to the route after the skipped turn',
    noWayBack: 'Head back to the route',
    done: 'Route complete',
    report: (d, n, m) => `${d} km driven. ${n ? `${n} missed ${n === 1 ? 'stretch' : 'stretches'} (${m}).` : 'Nothing missed.'}`,
    eta: (h, m) => (h ? `${h} h ${m} min left` : `${m} min left`),
    recenter: 'Re-centre',
    menu: 'Menu',
    close: 'Close',
    skipTurn: 'Skip to the next turn (street closed)',
    backTurn: 'Go back one turn',
    fromHere: 'Continue from where I am',
    lap: (i, n) => `Lap ${i}/${n}`,
    lapRow: 'Lap', lapHint: 'If the app has it wrong, set it here', lapLess: 'One lap less', lapMore: 'One lap more',
    lapIs: (lap) => `${lap} now. If that is wrong, set it in the menu`,
    voice: 'Voice',
    voiceOpts: { en: 'English voice', ru: 'Russian voice', ka: 'Georgian voice', beep: 'Beeps only', off: 'Silent' },
    language: 'Language',
    missedTitle: 'Missed stretches',
    missedNone: 'Nothing missed so far.',
    missedAt: (a, len) => `at ${a} km · ${len}`,
    simulate: 'Practice drive (simulation)',
    simMiss: 'Miss the next turn',
    simMissShort: 'Miss a turn', simStopShort: 'Stop',
    simSpeed: 'Speed',
    stopSim: 'Stop practice',
    endNav: 'Stop navigation',
    skip: { listed: (m) => `Skipped ${m}`, again: (m) => `Skipped ${m}: the route passes there again`,
      driven: (m) => `Skipped ${m}: already driven`, passed: (m) => `Skipped ${m}` },
    goBack: 'Go back',
    rejoined: 'Back on the route',
    readError: 'Could not read this file.',
    gpsDenied: 'Location is blocked for this page. On iPhone: Settings → Privacy & Security → Location Services → Safari Websites → While Using the App, then reload.',
    gpsError: 'No GPS signal yet.',
    keepOn: 'Keep the screen on: Settings → Display & Brightness → Auto-Lock → Never.',
    notKept: 'The phone cannot save the progress. Do not close the app until the drive is over.',
    offlineReady: 'Map saved for offline use around this route',
    previewTitle: 'Turns on this route',
    prev: 'Previous', next: 'Next', startHere: 'Start from this turn',
    of: (i, n) => `${i} of ${n}`,
    gpsTitle: {
      denied: 'No GPS connection', nofix: 'No GPS connection',
      coarse: (a) => `Location is only approximate (±${a})`,
    },
    retry: 'Try again', practice: 'Practice drive',
    gpsAcc: (m) => `GPS ±${m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`}`, gpsNone: 'No GPS yet', gpsWait: 'GPS: waiting for an update',
    gpsOff: 'GPS off',
    pauseNav: 'Pause navigation', resumeNav: 'Continue navigation', pausedTitle: 'Navigation paused',
    pausedText: 'GPS is off: nothing is recorded during the pause. Tap Continue navigation when you are ready.',
    recenterLabel: 'Back to the car',
    waitingPrecise: () => 'Waiting for precise GPS…',
    // night design (1.5)
    tagOff: 'Off the route', tagStart: 'To the start', tagResume: 'Back to where you stopped', tagNext: 'To the route', tagPaused: 'Paused',
    km: (v) => `${v} km`,
    timeLeft: (h, m) => (h ? `${h} h ${m} min` : `${m} min`),
    // voice choice (1.5.4)
    voiceLang: 'Voice', voiceNames: { ka: 'ქართული', en: 'English' },
    // driver notes (1.14)
    noteAdd: 'Add a note', notes: 'Notes', noteN: (n) => `Note ${n}`, noteAhead: 'Note ahead',
    noteKinds: { closed: 'Street closed', spot: 'Good place for a parking lot', works: 'Roadworks', hidden: 'Lot not visible', newlot: 'New parking lot', nolot: 'No parking lot', other: 'Other' },
    recording: 'Recording: speak now', micAsk: 'Asking for the microphone…', noMic: 'No microphone: pick a type',
    save: 'Save', del: 'Delete', cancel: 'Cancel', undo: 'Undo',
    noteSaved: (n) => `Note ${n} saved`, notePractice: (n) => `Note ${n} saved (practice: not sent)`, noteDeleted: 'Note deleted',
    today: 'Today', atKm: (k) => `at km ${k}`, listen: 'Listen',
    addText: 'Add text', edit: 'Edit', onlyStopped: 'Typing only while stopped', textPh: 'What is here?',
    notesNone: 'No notes on this route yet.', allNotes: 'All notes on the map',
    noGpsNote: 'No GPS yet: the note cannot be placed on the map',
    sendOff: 'Notes are kept on this phone: no server connected yet.',
    sendAll: 'Everything sent.', sendWait: (n) => `To send: ${n}`, sendSoon: 'in a few seconds',
    sendOffline: 'waiting for the internet', sendRetry: 'not sent yet, trying again', sending: 'sending…', sendNow: 'Send now',
    finishDay: 'Finish the day and send the report',
    reportSent: (t) => `Day report sent · ${t}`, reportWaiting: 'The day report goes out when there is internet',
    phoneName: 'Name', phonePh: 'e.g. Car 2',
    // the map (1.15 notes map; 1.17 every layer)
    map: 'Map', back: 'Back', nmCount: (n) => (n === 1 ? '1 note' : `${n} notes`),
    nmLoading: 'loading…', nmOffline: 'No internet', nmError: 'Could not load the notes',
    noteShared: 'Note', otherPhone: 'Unnamed phone', thisPhone: 'This phone', noteDone: 'Done',
    layers: 'Layers', close: 'Close',
    layNotes: 'Notes', layLots: 'Parking lots', layCov: 'Coverage', layRoute: 'Route',
    num: (n) => n.toLocaleString('en-US'),
    lotsCount: (n) => (n === 1 ? '1 parking lot' : `${n} parking lots`), lotPlain: 'Parking lot', lotEv: 'With EV chargers',
    covKm: (km) => `${km} km driven`, covNone: 'Nothing driven here yet', covDriven: 'Driven', covMissed: 'Missed',
    covMine: 'This phone’s drives only', covError: 'Could not load the coverage',
    city: { tbilisi: 'Tbilisi', batumi: 'Batumi' },
    playFail: 'Could not play: it needs the internet',
    // deleting a note on the map (1.19)
    deleting: 'Deleting…', restoring: 'Bringing it back…', goneForAll: 'Note deleted for everyone', backForAll: 'Note is back',
    delOffline: 'No internet: the note was not deleted', delNotReady: 'Another phone’s note cannot be deleted yet: the database needs its update',
    delFail: 'Not deleted: try again', undoFail: 'Could not bring it back: the office can', delGone: 'This note was already deleted',
    // the gap sweep (1.19)
    sweep: 'Sweep the gaps', sweepName: 'Missed stretches', gapsN: (n) => (n === 1 ? '1 stretch' : `${n} stretches`),
    sweepPlanning: 'Planning…', sweepRoute: 'Route', sweepTime: 'Time', sweepToStart: 'To the start', sweepGo: 'Start',
    sweepLost: (n) => `${n} left out: the street map has no way there`, sweepNone: 'No way to these stretches was found',
    sweepNoNet: 'The street map could not be loaded: try with internet', sweepMany: 'Too many at once: zoom in',
    sweepLeft: (n, m) => (n ? `${n} still to drive · ${m}` : 'Every gap is driven'), sweepBack: (name) => `Back to: ${name}`,
    gapPill: (n, where) => `Missed: ${n}${where ? ` · ${where}` : ''}`, gapHere: 'here',
    sweepPassed: (m) => `Skipped ${m}: nothing to film there`, sweepDoneAll: 'Every gap is driven.', sweepOver: 'Every gap is driven',
  },
  ka: {
    appName: 'STS NAV',
    routes: 'მარშრუტები',
    dayNumber: (n) => `დღე ${n}`,
    loadingDay: (n) => `იტვირთება დღე ${n}…`,
    dayLoadError: (n) => `დღე ${n} ვერ ჩაიტვირთა. შეამოწმეთ ინტერნეტკავშირი და სცადეთ ხელახლა.`,
    start: 'ნავიგაციის დაწყება',
    continueNav: 'გაგრძელება',
    restart: 'თავიდან დაწყება',
    restartConfirm: 'დავიწყოთ თავიდან? ამ ტელეფონზე დღევანდელი პროგრესი და გამოტოვებულების სია წაიშლება.',
    preview: 'მოსახვევების შემოწმება',
    loading: 'მარშრუტი იკითხება…',
    loadingMap: 'ქუჩების რუკა იტვირთება…',
    notMatched: 'ქუჩების რუკის გარეთაა: მხოლოდ ისრები, ქუჩების სახელების გარეშე',
    progress: (d, t, p) => `${d} / ${t} კმ · ${p}%`,
    donePct: (p) => `გავლილია ${p}%`,     // 1.23
    stopLast: 'სადაც ბოლო მანქანა გაჩერდა', stopOwn: 'სადაც ეს ტელეფონი გაჩერდა',
    restartDriven: (d) => `დავიწყოთ თავიდან? ეს მარშრუტი უკვე გავლილია ${d} კმ-მდე.`,
    missedSummary: (n, m) => (n ? `გამოტოვებული მონაკვეთები: ${n}\u00a0·\u00a0${m}` : 'ჯერ არაფერი გამოტოვებულა'),
    dist: (m) => km(m, 'მ', 'კმ'),
    kind: {
      left: 'მოუხვიეთ მარცხნივ', right: 'მოუხვიეთ მარჯვნივ', 'slight-left': 'ოდნავ მარცხნივ', 'slight-right': 'ოდნავ მარჯვნივ',
      'sharp-left': 'მკვეთრად მარცხნივ', 'sharp-right': 'მკვეთრად მარჯვნივ', 'keep-left': 'დარჩით მარცხენა მხარეს',
      'keep-right': 'დარჩით მარჯვენა მხარეს', straight: 'გააგრძელეთ პირდაპირ', uturn: 'შემობრუნდით',
      arrive: 'მარშრუტის დასასრული', rejoin: 'დაბრუნდით მარშრუტზე',
      roundabout: (n) => `წრიული მოძრაობა: ${n === 1 ? '1-ლი' : `მე-${n}`} გასასვლელი`,
    },
    uturnEnd: 'ჩიხის ბოლოს შემობრუნდით',
    waitingGps: 'GPS-ის მოლოდინი…',
    offRoute: 'მიჰყევით ნარინჯისფერ ხაზს',
    toStart: 'მიდით მარშრუტის დასაწყისამდე',
    toResume: 'დაბრუნდით იქ, სადაც გაჩერდით',
    toNext: 'მიდით მარშრუტამდე გამოტოვებული მოსახვევის შემდეგ',
    noWayBack: 'დაბრუნდით მარშრუტზე',
    done: 'მარშრუტი დასრულდა',
    report: (d, n, m) => `გავლილია ${d} კმ. ${n ? `გამოტოვებული მონაკვეთები: ${n} (${m}).` : 'არაფერი გამოტოვებულა.'}`,
    eta: (h, m) => (h ? `დარჩა ${h} სთ ${m} წთ` : `დარჩა ${m} წთ`),
    recenter: 'ცენტრში',
    menu: 'მენიუ',
    close: 'დახურვა',
    skipTurn: 'შემდეგ მოსახვევზე გადასვლა (ქუჩა დაკეტილია)',
    backTurn: 'ერთი მოსახვევით უკან',
    fromHere: 'გაგრძელება იქიდან, სადაც ვარ',
    lap: (i, n) => `წრე ${i}/${n}`,
    lapRow: 'წრე', lapHint: 'თუ აპი შეცდა, აქ შეასწორეთ', lapLess: 'ერთი წრით ნაკლები', lapMore: 'ერთი წრით მეტი',
    lapIs: (lap) => `ახლა არის ${lap}. თუ ასე არ არის, შეასწორეთ მენიუში`,
    voice: 'ხმა',
    voiceOpts: { en: 'ინგლისური ხმა', ru: 'რუსული ხმა', ka: 'ქართული ხმა', beep: 'მხოლოდ სიგნალი', off: 'უხმოდ' },
    language: 'ენა',
    missedTitle: 'გამოტოვებული მონაკვეთები',
    missedNone: 'ჯერ არაფერი გამოტოვებულა.',
    missedAt: (a, len) => `${a} კმ-ზე · ${len}`,
    simulate: 'სავარჯიშო მგზავრობა (სიმულაცია)',
    simMiss: 'შემდეგი მოსახვევის გამოტოვება',
    simMissShort: 'მოსახვევის გამოტოვება', simStopShort: 'შეწყვეტა',
    simSpeed: 'სიჩქარე',
    stopSim: 'ვარჯიშის შეწყვეტა',
    endNav: 'ნავიგაციის შეწყვეტა',
    skip: { listed: (m) => `გამოვტოვეთ ${m}`, again: (m) => `გამოვტოვეთ ${m}: მარშრუტი იქ კიდევ გაივლის`,
      driven: (m) => `გამოვტოვეთ ${m}: იქ უკვე გავლილია`, passed: (m) => `გამოვტოვეთ ${m}` },
    goBack: 'უკან დაბრუნება',
    rejoined: 'ისევ მარშრუტზე ხართ',
    readError: 'ფაილის წაკითხვა ვერ მოხერხდა.',
    gpsDenied: 'ამ გვერდისთვის მდებარეობა დაბლოკილია. iPhone: Settings → Privacy & Security → Location Services → Safari Websites → While Using the App, შემდეგ გვერდი განაახლეთ.',
    gpsError: 'GPS სიგნალი ჯერ არ არის.',
    keepOn: 'ეკრანი რომ არ ჩაქრეს: Settings → Display & Brightness → Auto-Lock → Never.',
    notKept: 'ტელეფონი პროგრესს ვერ ინახავს. გზის დასრულებამდე აპი არ დახუროთ.',
    offlineReady: 'ამ მარშრუტის რუკა შენახულია ინტერნეტის გარეშე გამოსაყენებლად',
    previewTitle: 'ამ მარშრუტის მოსახვევები',
    prev: 'წინა', next: 'შემდეგი', startHere: 'დაწყება ამ მოსახვევიდან',
    of: (i, n) => `${i} / ${n}`,
    gpsTitle: {
      denied: 'GPS კავშირი არ არის', nofix: 'GPS კავშირი არ არის',
      coarse: (a) => `მდებარეობა მხოლოდ მიახლოებითია (±${a})`,
    },
    retry: 'თავიდან ცდა', practice: 'სავარჯიშო მგზავრობა',
    gpsAcc: (m) => `GPS ±${m < 1000 ? `${Math.round(m)} მ` : `${(m / 1000).toFixed(1)} კმ`}`, gpsNone: 'GPS ჯერ არ არის', gpsWait: 'GPS: განახლების მოლოდინი',
    gpsOff: 'GPS გამორთულია',
    pauseNav: 'ნავიგაციის პაუზა', resumeNav: 'ნავიგაციის გაგრძელება', pausedTitle: 'ნავიგაცია დაპაუზებულია',
    pausedText: 'GPS გამორთულია: პაუზის დროს არაფერი იწერება. როცა მზად იქნებით, დააჭირეთ „ნავიგაციის გაგრძელებას“.',
    recenterLabel: 'მანქანასთან დაბრუნება',
    waitingPrecise: () => 'ზუსტი GPS-ის მოლოდინი…',
    // night design (1.5)
    tagOff: 'მარშრუტს გადაუხვიეთ', tagStart: 'დასაწყისისკენ', tagResume: 'გაჩერების ადგილისკენ', tagNext: 'მარშრუტისკენ', tagPaused: 'პაუზა',
    km: (v) => `${v} კმ`,
    timeLeft: (h, m) => (h ? `${h} სთ ${m} წთ` : `${m} წთ`),
    // voice choice (1.5.4)
    voiceLang: 'ხმის ენა', voiceNames: { ka: 'ქართული', en: 'English' },
    // driver notes (1.14)
    noteAdd: 'შენიშვნის დამატება', notes: 'შენიშვნები', noteN: (n) => `შენიშვნა ${n}`, noteAhead: 'შენიშვნა წინ',
    noteKinds: { closed: 'ქუჩა დაკეტილია', spot: 'კარგი ადგილი ავტოსადგომისთვის', works: 'გზის რემონტი', hidden: 'ავტოსადგომი არ ჩანს', newlot: 'ახალი ავტოსადგომი', nolot: 'ავტოსადგომი არ არის', other: 'სხვა' },
    recording: 'იწერება — ისაუბრეთ', micAsk: 'მიკროფონის ნებართვა…', noMic: 'მიკროფონი მიუწვდომელია: აირჩიეთ ტიპი',
    save: 'შენახვა', del: 'წაშლა', cancel: 'გაუქმება', undo: 'აღდგენა',
    noteSaved: (n) => `შენიშვნა ${n} შენახულია`, notePractice: (n) => `შენიშვნა ${n} შენახულია (ვარჯიში: არ გაიგზავნება)`, noteDeleted: 'შენიშვნა წაიშალა',
    today: 'დღეს', atKm: (k) => `${k} კმ-ზე`, listen: 'მოსმენა',
    addText: 'ტექსტის დამატება', edit: 'შეცვლა', onlyStopped: 'წერა — მხოლოდ გაჩერებისას', textPh: 'რა არის აქ?',
    notesNone: 'ამ მარშრუტზე შენიშვნები ჯერ არ არის.', allNotes: 'ყველა შენიშვნა რუკაზე',
    noGpsNote: 'GPS ჯერ არ არის: შენიშვნას რუკაზე ვერ დავამაგრებთ',
    sendOff: 'შენიშვნები ამ ტელეფონზე ინახება: სერვერი ჯერ არ არის მიერთებული.',
    sendAll: 'ყველაფერი გაგზავნილია.', sendWait: (n) => `გასაგზავნია: ${n}`, sendSoon: 'რამდენიმე წამში',
    sendOffline: 'ინტერნეტის მოლოდინი', sendRetry: 'ჯერ ვერ გაიგზავნა, ისევ ვცდით', sending: 'იგზავნება…', sendNow: 'ახლავე გაგზავნა',
    finishDay: 'დღის დასრულება და ანგარიშის გაგზავნა',
    reportSent: (t) => `დღის ანგარიში გაიგზავნა · ${t}`, reportWaiting: 'დღის ანგარიში გაიგზავნება, როცა ინტერნეტი იქნება',
    phoneName: 'სახელი', phonePh: 'მაგ. მანქანა 2',
    // the map (1.15 notes map; 1.17 every layer)
    map: 'რუკა', back: 'უკან', nmCount: (n) => `${n} შენიშვნა`,
    nmLoading: 'იტვირთება…', nmOffline: 'ინტერნეტი არ არის', nmError: 'შენიშვნები ვერ ჩაიტვირთა',
    noteShared: 'შენიშვნა', otherPhone: 'უსახელო ტელეფონი', thisPhone: 'ეს ტელეფონი', noteDone: 'დამუშავებულია',
    layers: 'ფენები', close: 'დახურვა',
    layNotes: 'შენიშვნები', layLots: 'ავტოსადგომები', layCov: 'დაფარვა', layRoute: 'მარშრუტი',
    num: (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0'),
    lotsCount: (n) => `${n} ავტოსადგომი`, lotPlain: 'ავტოსადგომი', lotEv: 'ელექტრო დამტენით',
    covKm: (km) => `${km} კმ გავლილი`, covNone: 'აქ ჯერ არაფერია გავლილი', covDriven: 'გავლილი', covMissed: 'გამოტოვებული',
    covMine: 'მხოლოდ ამ ტელეფონის მგზავრობები', covError: 'დაფარვა ვერ ჩაიტვირთა',
    city: { tbilisi: 'თბილისი', batumi: 'ბათუმი' },
    playFail: 'ჩანაწერი ვერ ჩაირთო: საჭიროა ინტერნეტი',
    // deleting a note on the map (1.19)
    deleting: 'იშლება…', restoring: 'აღდგება…', goneForAll: 'შენიშვნა წაიშალა ყველასთვის', backForAll: 'შენიშვნა აღდგა',
    delOffline: 'ინტერნეტი არ არის: შენიშვნა არ წაშლილა', delNotReady: 'სხვა ტელეფონის შენიშვნის წაშლა ჯერ არ შეიძლება: ბაზა განსაახლებელია',
    delFail: 'ვერ წაიშალა, სცადეთ ხელახლა', undoFail: 'ვერ აღდგა: ოფისს შეუძლია აღადგინოს', delGone: 'ეს შენიშვნა უკვე წაშლილია',
    // the gap sweep (1.19)
    sweep: 'გამოტოვებულების გავლა', sweepName: 'გამოტოვებულები', gapsN: (n) => `${n} მონაკვეთი`,
    sweepPlanning: 'იგეგმება…', sweepRoute: 'მარშრუტი', sweepTime: 'დრო', sweepToStart: 'დასაწყისამდე', sweepGo: 'დაწყება',
    sweepLost: (n) => `${n} მონაკვეთი გეგმაში არ არის: ქუჩების რუკაზე იქ მისასვლელი ვერ მოიძებნა`, sweepNone: 'ამ მონაკვეთებამდე მისასვლელი ვერ მოიძებნა',
    sweepNoNet: 'ქუჩების რუკა ვერ ჩაიტვირთა: სცადეთ ინტერნეტით', sweepMany: 'ერთად ძალიან ბევრია: მოაახლოვეთ რუკა',
    sweepLeft: (n, m) => (n ? `დარჩა ${n} მონაკვეთი · ${m}` : 'ყველა გამოტოვებული გავლილია'), sweepBack: (name) => `დაბრუნება: ${name}`,
    gapPill: (n, where) => `გამოტოვებული: ${n}${where ? ` · ${where}` : ''}`, gapHere: 'აქ',
    sweepPassed: (m) => `გამოვტოვეთ ${m}: იქ გადასაღები არაფერი იყო`, sweepDoneAll: 'ყველა გამოტოვებული გავლილია.', sweepOver: 'ყველა გავლილია',
  },
};

/* ------------------------------------------------------------------ spoken prompts */

const ORD_EN = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];
const ORD_RU = ['первый', 'второй', 'третий', 'четвёртый', 'пятый', 'шестой', 'седьмой', 'восьмой'];

export function spokenMeters(m) {
  if (m < 100) return Math.max(10, Math.round(m / 10) * 10);
  if (m < 500) return Math.round(m / 50) * 50;
  return Math.round(m / 100) * 100;
}

const SAY = {
  en: {
    act: {
      left: 'turn left', right: 'turn right', 'slight-left': 'bear left', 'slight-right': 'bear right',
      'sharp-left': 'make a sharp left', 'sharp-right': 'make a sharp right', 'keep-left': 'keep left',
      'keep-right': 'keep right', straight: 'go straight on', uturn: 'make a U-turn', arrive: 'the route ends',
      rejoin: 'you are back on the route', roundabout: (n) => `at the roundabout, take the ${ORD_EN[n - 1] || n + 'th'} exit`,
    },
    far: (d, a) => `In ${d} meters, ${a}.`,
    near: (a, t) => `${a[0].toUpperCase()}${a.slice(1)}${t ? `, then ${t}` : ''}.`,
    off: 'Off the route. Follow the orange line back.',
    rejoin: 'Back on the route.',
    skip: (m) => `Skipped ${m} meters. It is on the missed list.`,
    start: 'Drive to the start of the route.',
    resume: 'Drive back to where you stopped.',
    done: 'Route complete.',
    go: 'Navigation started.',
    paused: 'Navigation paused.',
    resumed: 'Navigation resumed.',
  },
  ru: {
    act: {
      left: 'поверните налево', right: 'поверните направо', 'slight-left': 'держитесь левее', 'slight-right': 'держитесь правее',
      'sharp-left': 'резко поверните налево', 'sharp-right': 'резко поверните направо', 'keep-left': 'держитесь левее',
      'keep-right': 'держитесь правее', straight: 'продолжайте прямо', uturn: 'развернитесь', arrive: 'маршрут заканчивается',
      rejoin: 'вы снова на маршруте', roundabout: (n) => `на круговом движении ${ORD_RU[n - 1] || n} съезд`,
    },
    far: (d, a) => `Через ${d} метров ${a}.`,
    near: (a, t) => `${a[0].toUpperCase()}${a.slice(1)}${t ? `, затем ${t}` : ''}.`,
    off: 'Вы сошли с маршрута. Следуйте по оранжевой линии.',
    rejoin: 'Вы снова на маршруте.',
    skip: (m) => `Пропущено ${m} метров. Это в списке пропущенных.`,
    start: 'Езжайте к началу маршрута.',
    resume: 'Вернитесь туда, где вы остановились.',
    done: 'Маршрут завершён.',
    go: 'Навигация началась.',
    paused: 'Навигация на паузе.',
    resumed: 'Навигация продолжена.',
  },
  ka: {
    act: {
      left: 'მოუხვიეთ მარცხნივ', right: 'მოუხვიეთ მარჯვნივ', 'slight-left': 'ოდნავ მარცხნივ', 'slight-right': 'ოდნავ მარჯვნივ',
      'sharp-left': 'მკვეთრად მარცხნივ', 'sharp-right': 'მკვეთრად მარჯვნივ', 'keep-left': 'დარჩით მარცხენა მხარეს',
      'keep-right': 'დარჩით მარჯვენა მხარეს', straight: 'გააგრძელეთ პირდაპირ', uturn: 'შემობრუნდით', arrive: 'მარშრუტი მთავრდება',
      rejoin: 'ისევ მარშრუტზე ხართ', roundabout: (n) => `წრიულ მოძრაობაზე ${n === 1 ? 'პირველი' : `მე-${n}`} გასასვლელი`,
    },
    far: (d, a) => `${d} მეტრში ${a}.`,
    near: (a, t) => `${a}${t ? `, შემდეგ ${t}` : ''}.`,
    off: 'მარშრუტს გადაუხვიეთ. ნარინჯისფერ ხაზს მიჰყევით.',
    rejoin: 'ისევ მარშრუტზე ხართ.',
    skip: (m) => `გამოტოვდა ${m} მეტრი. დაემატა სიაში.`,
    start: 'მიდით მარშრუტის დასაწყისამდე.',
    resume: 'დაბრუნდით იქ, სადაც გაჩერდით.',
    done: 'მარშრუტი დასრულდა.',
    go: 'ნავიგაცია დაიწყო.',
    paused: 'ნავიგაცია დაპაუზდა.',
    resumed: 'ნავიგაცია გაგრძელდა.',
  },
};

function act(L, m) {
  if (m.kind === 'roundabout') return L.act.roundabout(m.exit);
  return L.act[m.kind] || L.act.straight;
}

// Text to speak for a navigator event, or '' if nothing should be said
export function speech(lang, e) {
  const L = SAY[lang] || SAY.en;
  switch (e.type) {
    case 'prompt':
      if (e.stage === 'far') return L.far(spokenMeters(e.dist), act(L, e.m));
      return L.near(act(L, e.m), e.then ? act(L, e.then) : '');
    case 'off': return L.off;
    case 'rejoin': return L.rejoin;
    case 'skip': return L.skip(spokenMeters(e.meters));
    case 'start': return L.start;
    case 'resume': return L.resume;
    case 'done': return L.done;
    case 'go': return L.go;
    case 'paused': return L.paused;
    case 'resumed': return L.resumed;
    default: return '';
  }
}

export const VOICE_LANG = { en: 'en', ru: 'ru', ka: 'ka' };
