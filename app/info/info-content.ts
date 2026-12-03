// The public information pages (Notion ticket "AdSense auf goalclicker.ch einrichten und korrekt prüfen", with the SEO ticket):
// what the game is, how to start, answers to common questions and what the site stores. They are server rendered, need no
// login and exist in German and English as separate addresses. Every statement describes something the game does today;
// numbers that balance updates change (prices, percentages, drop chances) are deliberately not named.

export type InfoLang = "de" | "en";
export type InfoPageKey = "overview" | "guide" | "faq" | "about";

export type InfoSection = { id: string; heading: string; paragraphs: string[]; list?: string[] };
export type InfoFaq = { question: string; answer: string };
export type InfoPage = {
  title: string;
  /** The meta description of the page. */
  description: string;
  heading: string;
  lead: string;
  sections: InfoSection[];
  faq?: InfoFaq[];
};

/** The address of every page in both languages. The overview of English is /en, German keeps /spiel. */
export const INFO_PATHS: Record<InfoLang, Record<InfoPageKey, string>> = {
  de: { overview: "/spiel", guide: "/anleitung", faq: "/faq", about: "/ueber" },
  en: { overview: "/en", guide: "/en/guide", faq: "/en/faq", about: "/en/about" },
};

export const INFO_PAGE_KEYS: readonly InfoPageKey[] = ["overview", "guide", "faq", "about"];

export const INFO_UI: Record<InfoLang, { brand: string; nav: Record<InfoPageKey, string>; navLabel: string; play: string; playNote: string; otherLanguage: string; otherLanguageName: string; footer: string; skip: string }> = {
  de: {
    brand: "Goal Clicker",
    nav: { overview: "Spielvorstellung", guide: "Anleitung", faq: "FAQ", about: "Über Goal Clicker" },
    navLabel: "Informationen zu Goal Clicker",
    play: "Jetzt spielen",
    playNote: "Kostenlos im Browser. Mit Gastzugang ohne Konto.",
    otherLanguage: "English",
    otherLanguageName: "Diese Seite auf Englisch lesen",
    footer: "Goal Clicker ist ein kostenloses Fussball-Idle-Spiel für den Browser.",
    skip: "Zum Inhalt springen",
  },
  en: {
    brand: "Goal Clicker",
    nav: { overview: "About the game", guide: "How to play", faq: "FAQ", about: "About Goal Clicker" },
    navLabel: "Information about Goal Clicker",
    play: "Play now",
    playNote: "Free in your browser. Guest access without an account.",
    otherLanguage: "Deutsch",
    otherLanguageName: "Diese Seite auf Deutsch lesen",
    footer: "Goal Clicker is a free football idle game for your browser.",
    skip: "Skip to content",
  },
};

const de: Record<InfoPageKey, InfoPage> = {
  overview: {
    title: "Goal Clicker: Fussball Clicker und Idle Manager im Browser",
    description: "Kostenloses Fussball-Idle-Spiel im Browser: Tore klicken, Club ausbauen, Packs mit Sammelkarten öffnen, Startelf aufstellen, aufsteigen und im Koop mit Freunden spielen.",
    heading: "Goal Clicker: dein eigener Fussballclub im Browser",
    lead: "Goal Clicker ist ein kostenloses Fussball-Idle-Spiel. Du klickst den Ball, sammelst Tore, baust damit deinen Club aus und steigst Liga für Liga auf. Du brauchst nichts zu installieren: Das Spiel läuft direkt im Browser auf Handy, Tablet und Computer.",
    sections: [
      {
        id: "idee",
        heading: "Die Spielidee",
        paragraphs: [
          "Jeder Klick auf den Ball bringt Tore. Mit Tore kaufst du Verstärkungen für deinen Club, die dir danach auch ohne Klicken laufend Tore einbringen. So wächst dein Einkommen von einem kleinen Dorfclub bis zu einem Verein an der Spitze.",
          "Das Spiel verbindet das ruhige Sammeln eines Idle-Spiels mit echten Fussballpartien: Du stellst deine Mannschaft auf, spielst Ligapartien und Pokalturniere und verfolgst die Spiele live in einer 2D-Ansicht.",
        ],
      },
      {
        id: "klicken-und-ausbauen",
        heading: "Tore klicken und den Club ausbauen",
        paragraphs: [
          "Der Ball auf der Startseite ist dein wichtigstes Werkzeug. Mit den gesammelten Toren kaufst du Upgrades, die den Wert deiner Klicks erhöhen und passiv Tore erzeugen, auch wenn du gerade nicht spielst.",
          "Tägliche Prämien, Wochenziele und Missionen geben dir zusätzliche Gründe, regelmässig vorbeizuschauen. Eine Rangliste zeigt, wie dein Club im Vergleich zu anderen steht.",
        ],
      },
      {
        id: "karten-und-packs",
        heading: "Sammelkarten, Packs und Walkouts",
        paragraphs: [
          "Im Packshop öffnest du Packs mit Spielerkarten, zum Beispiel das Scout Pack, das Elite Pack und das Spezialkarten-Pack. Neue Clubs erhalten zum Einstieg ein Willkommenspack.",
          "Seltene Karten werden mit einer Walkout-Animation gefeiert. Alle Karten, die du gezogen hast, sammelt das Album. Doppelte Karten sind nicht verloren: Sie werden zu Fragmenten, mit denen du weitere Packs bekommst.",
        ],
      },
      {
        id: "kader-und-partien",
        heading: "Kader, Startelf und Live-Partien",
        paragraphs: [
          "Aus deinen Karten stellst du die Startelf zusammen, wählst die Formation und bestimmst die Bank. Die Funktion «Beste Startelf» schlägt dir die stärkste Aufstellung vor, und einzelne Lieblingsspieler kannst du in der Elf fixieren.",
          "Die Partien laufen live in einer 2D-Ansicht mit Halbzeit, Wechseln, Live-Ticker und Statistik. Bei Auswärtsspielen reist deine Mannschaft über eine Karte zum Stadion des Gegners.",
        ],
        list: [
          "Wechsel während der Partie in mehreren Fenstern",
          "Gelbe und rote Karten, Verletzungen und Sperren",
          "Live-Ticker mit den neuesten Ereignissen zuerst",
        ],
      },
      {
        id: "saison-und-karriere",
        heading: "Saison, Ligaaufstieg und Karriere",
        paragraphs: [
          "Dein Club startet in der untersten Liga und spielt Saison für Saison um den Aufstieg. Die Tabelle zeigt Form und Ergebnisse, Auf- und Absteiger werden am Saisonende ermittelt. Daneben gibt es Pokalturniere wie den Stadionpokal, den Champions Pokal und die Weltmeisterschaft.",
          "In der Karriere verfolgst du die Statistik deiner Spieler. Spezialkarten wachsen mit deinen Einsätzen weiter und können bis zu 100 Punkte erreichen. Wer die oberste Liga erreicht, kann mit Prestige neu beginnen und erhält dauerhafte Vorteile.",
        ],
      },
      {
        id: "koop",
        heading: "Koop-Multiplayer mit Freunden",
        paragraphs: [
          "In einer gemeinsamen Spielwelt führen bis zu vier Spieler zusammen einen Club. Du erstellst eine Welt, gibst ihr einen Namen und teilst den Raumcode. Alle Mitspieler sehen denselben Spielstand. Für den Koop-Modus brauchst du ein Konto.",
        ],
      },
      {
        id: "konto-und-geraete",
        heading: "Mit oder ohne Konto spielen",
        paragraphs: [
          "Du kannst als Gast sofort loslegen. Der Gast-Spielstand bleibt in diesem Browser gespeichert. Mit einem Konto, per Google oder mit Benutzername und Passwort, liegt dein Spielstand in der Cloud und ist auf all deinen Geräten gleich. Einen Gast-Spielstand kannst du später in ein Konto übernehmen.",
          "Goal Clicker gibt es auf Deutsch und auf Englisch. Das Spiel lässt sich zudem als App zum Startbildschirm hinzufügen und spielt sich auch ohne Verbindung weiter.",
        ],
      },
    ],
  },
  guide: {
    title: "Anleitung: so spielst du Goal Clicker",
    description: "Goal Clicker Schritt für Schritt: Gast oder Konto wählen, Tore klicken, Verstärkungen kaufen, Willkommenspack öffnen, Startelf aufstellen, erste Partie spielen und Koop starten.",
    heading: "Anleitung: so spielst du Goal Clicker",
    lead: "Diese Anleitung führt dich in zehn kurzen Schritten durch dein erstes Spiel. Im Spiel selbst begleitet dich ausserdem eine kleine Aufgabenkarte, die sich beim Erledigen selbst abhakt.",
    sections: [
      {
        id: "schritt-1",
        heading: "1. Starten: als Gast oder mit Konto",
        paragraphs: [
          "Öffne goalclicker.ch. Auf dem Startbildschirm wählst du «Als Gast fortfahren» oder meldest dich an. Als Gast spielst du sofort und nur allein, und dein Spielstand bleibt in diesem Browser. Mit einem Konto wird der Spielstand in der Cloud gespeichert und du kannst den Koop-Modus nutzen.",
        ],
      },
      {
        id: "schritt-2",
        heading: "2. Den Ball klicken",
        paragraphs: [
          "Auf der Seite «Home» klickst oder tippst du auf den Ball. Jeder Treffer bringt dir Tore. Mehrere schnelle Klicks hintereinander bauen eine Kombo auf.",
        ],
      },
      {
        id: "schritt-3",
        heading: "3. Verstärkungen kaufen",
        paragraphs: [
          "Mit den Toren kaufst du Verstärkungen für deinen Club. Sie erhöhen den Wert deiner Klicks oder bringen passiv Tore, auch während du etwas anderes machst. Kaufe zuerst das, was sich am schnellsten bezahlt macht.",
        ],
      },
      {
        id: "schritt-4",
        heading: "4. Das Willkommenspack öffnen",
        paragraphs: [
          "Ein neuer Club erhält im Packshop («Packs & Album») ein Willkommenspack. Öffne es und erlebe deinen ersten Walkout. Die gezogene Karte gehört dir und steht ab sofort in deinem Kader zur Verfügung.",
        ],
      },
      {
        id: "schritt-5",
        heading: "5. Kader und Startelf",
        paragraphs: [
          "Auf der Seite «Kader» stellst du deine Startelf zusammen und wählst die Formation. Du kannst Spieler per Hand verschieben oder «Beste Startelf» verwenden, damit das Spiel die stärkste Aufstellung vorschlägt. Spieler, die du unbedingt in der Elf haben willst, kannst du fixieren.",
        ],
      },
      {
        id: "schritt-6",
        heading: "6. Die erste Partie",
        paragraphs: [
          "Auf der Seite «Saison» oder «Spiele» startest du eine Partie. Du siehst sie live in der 2D-Ansicht und kannst jederzeit zum Live-Ticker oder zur Statistik wechseln. In der Halbzeit und in den erlaubten Wechselfenstern tauschst du Spieler aus.",
        ],
        list: [
          "Mit «Wechsel» pausierst du die Partie und tauschst in Ruhe aus.",
          "Verletzte oder gesperrte Spieler fehlen in der nächsten Partie.",
        ],
      },
      {
        id: "schritt-7",
        heading: "7. Saison und Aufstieg",
        paragraphs: [
          "In der Saison spielst du gegen die anderen Clubs deiner Liga. Eine gute Tabellenplatzierung bringt den Aufstieg in die nächsthöhere Liga, eine schwache den Abstieg. In höheren Ligen schaltest du neue Packs und Möglichkeiten frei.",
        ],
      },
      {
        id: "schritt-8",
        heading: "8. Packs und Album",
        paragraphs: [
          "Im Packshop gibst du Tore oder Fragmente für neue Packs aus. Alle gezogenen Karten erscheinen im Album. Doppelte Karten werden zu Fragmenten, die du für weitere Packs verwenden kannst.",
        ],
      },
      {
        id: "schritt-9",
        heading: "9. Koop starten",
        paragraphs: [
          "Melde dich mit einem Konto an und öffne den Koop-Modus. Wähle «Welt erstellen», gib ihr einen Namen und teile den Raumcode mit bis zu drei Mitspielern. Wer den Code eingibt, tritt der Welt bei. Alle Mitspieler spielen am gleichen Club.",
        ],
      },
      {
        id: "schritt-10",
        heading: "10. Tägliche Prämie, Ziele und Prestige",
        paragraphs: [
          "Hole jeden Tag deine Tagesprämie ab. Am siebten Tag der Serie gibt es ein Spezialkarten-Pack. Wochenziele und Missionen belohnen dich zusätzlich. Wenn du die oberste Liga erreichst, kannst du mit Prestige neu beginnen. Dein Album bleibt dabei erhalten.",
        ],
      },
      {
        id: "speichern",
        heading: "Spielstand speichern und sichern",
        paragraphs: [
          "Das Spiel speichert automatisch. Im Konto liegt der Spielstand zusätzlich in der Cloud. Du kannst ihn ausserdem jederzeit als Datei sichern und später wieder laden. Meldest du dich als Gast mit einem Konto an, übernimmt das Spiel deinen Gast-Spielstand oder lässt dich zwischen beiden wählen.",
        ],
      },
    ],
  },
  faq: {
    title: "FAQ: häufige Fragen zu Goal Clicker",
    description: "Antworten zu Goal Clicker: Ist das Spiel kostenlos, muss ich mich anmelden, wie funktioniert Koop, wo liegt mein Spielstand und was passiert mit doppelten Karten?",
    heading: "Häufige Fragen zu Goal Clicker",
    lead: "Hier findest du kurze Antworten auf die Fragen, die am häufigsten gestellt werden. Ausführlicher beschreibt die Anleitung den Einstieg.",
    sections: [],
    faq: [
      { question: "Ist Goal Clicker kostenlos?", answer: "Ja. Du kannst Goal Clicker kostenlos im Browser spielen. Es ist nichts zu installieren." },
      { question: "Muss ich mich anmelden?", answer: "Nein. Du kannst als Gast sofort spielen. Als Gast spielst du allein, und dein Spielstand bleibt in diesem Browser. Für den Koop-Modus und für einen Spielstand auf mehreren Geräten brauchst du ein Konto." },
      { question: "Wie melde ich mich an?", answer: "Du kannst dich mit Google oder mit einem Benutzernamen und Passwort anmelden. Bei der Anmeldung mit Benutzernamen gibt es keine E-Mail-Adresse, darum lässt sich das Passwort nicht zurücksetzen. Merke es dir gut." },
      { question: "Wo wird mein Spielstand gespeichert?", answer: "Als Gast in diesem Browser. Mit einem Konto zusätzlich in der Cloud, damit er auf allen deinen Geräten gleich ist. Du kannst den Spielstand ausserdem als Datei sichern." },
      { question: "Kann ich meinen Gast-Spielstand in ein Konto übernehmen?", answer: "Ja. Wenn du dich anmeldest, übernimmt das Spiel deinen Gast-Spielstand. Hat dein Konto bereits einen Spielstand, wählst du, welcher weitergespielt wird." },
      { question: "Wie funktioniert der Koop-Modus?", answer: "Bis zu vier Spieler führen gemeinsam einen Club. Ein Spieler erstellt eine Welt und teilt den Raumcode. Die anderen treten mit dem Code bei. Für den Koop-Modus brauchst du ein Konto." },
      { question: "Was sind Packs und Walkouts?", answer: "Packs enthalten Spielerkarten. Wird eine seltene Karte gezogen, feiert das Spiel sie mit einer Walkout-Animation. Alle gezogenen Karten sammelt das Album." },
      { question: "Was passiert mit doppelten Karten?", answer: "Doppelte Karten gehen nicht verloren. Du erhältst Fragmente dafür, mit denen du weitere Packs bekommst." },
      { question: "Wie steige ich in eine höhere Liga auf?", answer: "Du spielst Saison für Saison gegen die Clubs deiner Liga. Wer die Saison gut abschliesst, steigt auf, wer schwach abschneidet, steigt ab. In höheren Ligen schaltest du neue Möglichkeiten frei." },
      { question: "Was ist Prestige?", answer: "Wer die oberste Liga erreicht, kann mit Prestige von vorne beginnen und erhält dauerhafte Vorteile. Das Album bleibt erhalten." },
      { question: "Wie funktioniert die Tagesprämie?", answer: "Du holst jeden Tag eine Prämie ab. Mit jedem weiteren Tag in Folge wächst die Serie. Am siebten Tag erhältst du ein Spezialkarten-Pack." },
      { question: "Kann ich auch ohne Internet spielen?", answer: "Ja, du kannst offline weiterspielen. Dein Fortschritt wird gespeichert, sobald die Verbindung zurück ist." },
      { question: "Gibt es das Spiel auf Englisch?", answer: "Ja. Goal Clicker gibt es auf Deutsch und auf Englisch. Die Sprache wählst du auf dem Startbildschirm oder in den Einstellungen." },
      { question: "Kann ich Goal Clicker als App installieren?", answer: "Ja. Du kannst das Spiel über das Menü deines Browsers zum Startbildschirm hinzufügen. Es startet dann wie eine App." },
      { question: "Wie lösche ich mein Konto?", answer: "In den Kontoeinstellungen im Spiel kannst du dein Profil löschen. Dabei werden dein Profil und dein Spielstand gelöscht und dein Login gesperrt." },
    ],
  },
  about: {
    title: "Über Goal Clicker: Projekt und gespeicherte Daten",
    description: "Über Goal Clicker: was das Projekt ist, welche Daten das Spiel speichert und wie du dein Konto und deinen Spielstand selbst verwalten kannst.",
    heading: "Über Goal Clicker",
    lead: "Goal Clicker ist ein eigenständiges Fussball-Idle-Spiel für den Browser. Diese Seite beschreibt das Projekt und erklärt, welche Daten das Spiel speichert.",
    sections: [
      {
        id: "projekt",
        heading: "Das Projekt",
        paragraphs: [
          "Goal Clicker wird unter goalclicker.ch kostenlos angeboten und laufend weiterentwickelt. Neue Funktionen, Verbesserungen und Korrekturen kommen regelmässig dazu. Die Spielregeln auf diesen Seiten beschreiben den aktuellen Stand.",
        ],
      },
      {
        id: "gespeicherte-daten",
        heading: "Was gespeichert wird",
        paragraphs: [
          "Das Spiel speichert nur, was es zum Spielen braucht:",
        ],
        list: [
          "Als Gast liegt dein Spielstand im Speicher deines Browsers auf deinem Gerät. Dazu kommen kleine Einstellungen wie Sprache und Farbschema.",
          "Mit einem Konto speichern wir dein Profil mit Benutzername und Anzeigename, deine Anmeldung und deinen Spielstand in der Cloud. Bei der Anmeldung mit Google nutzt das Spiel die Anmeldung von Google.",
          "Im Koop-Modus sehen Mitspieler deinen Anzeigenamen und den gemeinsamen Spielstand der Welt.",
          "Das Spiel setzt keine Analyse- oder Werbe-Skripte ein und zeigt zurzeit keine Werbung.",
        ],
      },
      {
        id: "kontrolle",
        heading: "Dein Spielstand und dein Konto gehören dir",
        paragraphs: [
          "Du kannst deinen Spielstand jederzeit als Datei sichern. In den Kontoeinstellungen im Spiel kannst du dein Profil löschen. Dabei werden dein Profil und dein Spielstand gelöscht und dein Login gesperrt.",
        ],
      },
      {
        id: "weiterlesen",
        heading: "Weiterlesen",
        paragraphs: [
          "Wie das Spiel funktioniert, beschreibt die Anleitung. Antworten auf häufige Fragen stehen in der FAQ.",
        ],
      },
    ],
  },
};

const en: Record<InfoPageKey, InfoPage> = {
  overview: {
    title: "Goal Clicker: a free football clicker and idle manager game",
    description: "Free football idle game for your browser: click goals, grow your club, open card packs, pick your starting eleven, climb the leagues and play co-op with friends.",
    heading: "Goal Clicker: your own football club in the browser",
    lead: "Goal Clicker is a free football idle game. You click the ball, collect goals, use them to build your club and climb the leagues one by one. There is nothing to install: the game runs right in your browser on phone, tablet and computer.",
    sections: [
      {
        id: "idea",
        heading: "The idea",
        paragraphs: [
          "Every click on the ball earns goals. With goals you buy upgrades for your club that keep earning goals for you even when you are not clicking. That way your income grows from a small village club to a team at the top.",
          "The game combines the calm collecting of an idle game with real football matches: you pick your team, play league games and cup tournaments and follow every match live in a 2D view.",
        ],
      },
      {
        id: "clicking-and-growing",
        heading: "Click goals and grow your club",
        paragraphs: [
          "The ball on the home page is your main tool. With the goals you collect you buy upgrades that raise the value of your clicks and produce goals passively, even while you are away.",
          "Daily rewards, weekly goals and missions give you more reasons to come back regularly. A leaderboard shows how your club compares with others.",
        ],
      },
      {
        id: "cards-and-packs",
        heading: "Collectible cards, packs and walkouts",
        paragraphs: [
          "In the pack shop you open packs of player cards, for example the Scout Pack, the Elite Pack and the Special Card Pack. New clubs receive a welcome pack to get started.",
          "Rare cards are celebrated with a walkout animation. The album collects every card you have drawn. Duplicates are not lost: they turn into fragments that you can use to get more packs.",
        ],
      },
      {
        id: "squad-and-matches",
        heading: "Squad, starting eleven and live matches",
        paragraphs: [
          "You build your starting eleven from your cards, choose the formation and set the bench. The Best Starting Eleven function suggests the strongest line-up, and you can pin favourite players in the team.",
          "Matches run live in a 2D view with half time, substitutions, a live ticker and statistics. For away games your team travels across a map to the opponent's stadium.",
        ],
        list: [
          "Substitutions during the match in several windows",
          "Yellow and red cards, injuries and suspensions",
          "A live ticker with the newest events first",
        ],
      },
      {
        id: "season-and-career",
        heading: "Season, promotion and career",
        paragraphs: [
          "Your club starts in the lowest league and plays for promotion season after season. The table shows form and results, and promotion and relegation are decided at the end of the season. There are also cup tournaments such as the Stadium Cup, the Champions trophy and the World Championship.",
          "In the career view you follow the statistics of your players. Special cards keep growing with your matches and can reach up to 100 points. Anyone who reaches the top league can start again with Prestige and gets lasting advantages.",
        ],
      },
      {
        id: "co-op",
        heading: "Co-op multiplayer with friends",
        paragraphs: [
          "In a shared world up to four players run one club together. You create a world, give it a name and share the room code. Everyone sees the same save. You need an account for co-op mode.",
        ],
      },
      {
        id: "account-and-devices",
        heading: "Play with or without an account",
        paragraphs: [
          "You can start right away as a guest. A guest save stays in this browser. With an account, through Google or with a username and password, your save is stored in the cloud and is the same on all your devices. You can move a guest save into an account later.",
          "Goal Clicker is available in German and in English. You can also add the game to your home screen as an app, and it keeps working without a connection.",
        ],
      },
    ],
  },
  guide: {
    title: "How to play Goal Clicker: a step by step guide",
    description: "How to play Goal Clicker step by step: choose guest or account, click goals, buy upgrades, open the welcome pack, set your eleven, play your first match and start co-op.",
    heading: "How to play Goal Clicker",
    lead: "This guide takes you through your first game in ten short steps. In the game itself a small task card also helps you along and ticks off each task by itself.",
    sections: [
      {
        id: "step-1",
        heading: "1. Start as a guest or with an account",
        paragraphs: [
          "Open goalclicker.ch. On the start screen you choose to continue as a guest or you sign in. As a guest you play at once and alone, and your save stays in this browser. With an account the save is stored in the cloud and you can use co-op mode.",
        ],
      },
      {
        id: "step-2",
        heading: "2. Click the ball",
        paragraphs: [
          "On the Home page you click or tap the ball. Every hit earns goals. Several quick clicks in a row build up a combo.",
        ],
      },
      {
        id: "step-3",
        heading: "3. Buy upgrades",
        paragraphs: [
          "With your goals you buy upgrades for your club. They raise the value of your clicks or earn goals passively while you do something else. Buy first what pays for itself fastest.",
        ],
      },
      {
        id: "step-4",
        heading: "4. Open the welcome pack",
        paragraphs: [
          "A new club receives a welcome pack in the pack shop (Packs and Album). Open it and enjoy your first walkout. The card you draw is yours and is available in your squad from now on.",
        ],
      },
      {
        id: "step-5",
        heading: "5. Squad and starting eleven",
        paragraphs: [
          "On the Squad page you build your starting eleven and choose the formation. You can move players by hand or use Best Starting Eleven so the game suggests the strongest line-up. Players you absolutely want in the team can be pinned.",
        ],
      },
      {
        id: "step-6",
        heading: "6. Your first match",
        paragraphs: [
          "On the Season or Matches page you start a match. You watch it live in the 2D view and can switch to the live ticker or the statistics at any time. At half time and in the allowed windows you make substitutions.",
        ],
        list: [
          "Open Substitutions to pause the match and make changes in peace.",
          "Injured or suspended players miss the next match.",
        ],
      },
      {
        id: "step-7",
        heading: "7. Season and promotion",
        paragraphs: [
          "In the season you play the other clubs of your league. A good table position earns promotion to the next league, a weak one means relegation. Higher leagues unlock new packs and options.",
        ],
      },
      {
        id: "step-8",
        heading: "8. Packs and album",
        paragraphs: [
          "In the pack shop you spend goals or fragments on new packs. Every card you draw appears in the album. Duplicates turn into fragments that you can use for more packs.",
        ],
      },
      {
        id: "step-9",
        heading: "9. Start co-op",
        paragraphs: [
          "Sign in with an account and open co-op mode. Choose Create world, give it a name and share the room code with up to three other players. Anyone who enters the code joins the world. All players play the same club.",
        ],
      },
      {
        id: "step-10",
        heading: "10. Daily reward, goals and Prestige",
        paragraphs: [
          "Claim your daily reward every day. On the seventh day of the streak you get a Special Card Pack. Weekly goals and missions reward you as well. When you reach the top league you can start again with Prestige. Your album is kept.",
        ],
      },
      {
        id: "saving",
        heading: "Saving and backing up your game",
        paragraphs: [
          "The game saves automatically. With an account the save is also stored in the cloud. You can also back it up as a file at any time and load it again later. If you sign in with an account after playing as a guest, the game takes over your guest save or lets you choose between the two.",
        ],
      },
    ],
  },
  faq: {
    title: "FAQ: frequently asked questions about Goal Clicker",
    description: "Answers to common questions about Goal Clicker: is the game free, do I have to sign in, how does co-op mode work, where is my save stored and what happens to duplicate cards.",
    heading: "Frequently asked questions about Goal Clicker",
    lead: "Here you find short answers to the questions that are asked most often. The guide describes how to get started in more detail.",
    sections: [],
    faq: [
      { question: "Is Goal Clicker free?", answer: "Yes. You can play Goal Clicker for free in your browser. There is nothing to install." },
      { question: "Do I have to sign in?", answer: "No. You can play as a guest right away. As a guest you play alone and your save stays in this browser. You need an account for co-op mode and for a save on several devices." },
      { question: "How do I sign in?", answer: "You can sign in with Google or with a username and password. A username login has no email address, so the password cannot be reset. Keep it somewhere safe." },
      { question: "Where is my save stored?", answer: "As a guest in this browser. With an account it is also stored in the cloud so it is the same on all your devices. You can also back up the save as a file." },
      { question: "Can I move my guest save into an account?", answer: "Yes. When you sign in, the game takes over your guest save. If your account already has a save, you choose which one to continue with." },
      { question: "How does co-op mode work?", answer: "Up to four players run one club together. One player creates a world and shares the room code. The others join with the code. You need an account for co-op mode." },
      { question: "What are packs and walkouts?", answer: "Packs contain player cards. When a rare card is drawn, the game celebrates it with a walkout animation. The album collects every card you have drawn." },
      { question: "What happens to duplicate cards?", answer: "Duplicates are not lost. You get fragments for them that you can use to get more packs." },
      { question: "How do I get promoted to a higher league?", answer: "You play season after season against the clubs of your league. A strong season earns promotion and a weak one means relegation. Higher leagues unlock new options." },
      { question: "What is Prestige?", answer: "Anyone who reaches the top league can start again with Prestige and gets lasting advantages. The album is kept." },
      { question: "How does the daily reward work?", answer: "You claim a reward every day. Each further day in a row grows the streak. On the seventh day you receive a Special Card Pack." },
      { question: "Can I play without an internet connection?", answer: "Yes, you can keep playing offline. Your progress is saved as soon as the connection is back." },
      { question: "Is the game available in German?", answer: "Yes. Goal Clicker is available in German and in English. You choose the language on the start screen or in the settings." },
      { question: "Can I install Goal Clicker as an app?", answer: "Yes. You can add the game to your home screen from your browser menu. It then starts like an app." },
      { question: "How do I delete my account?", answer: "In the account settings in the game you can delete your profile. This deletes your profile and your save and blocks your login." },
    ],
  },
  about: {
    title: "About Goal Clicker: the project and stored data",
    description: "About Goal Clicker: what the project is, which data the game stores and how you can manage your account and your save yourself.",
    heading: "About Goal Clicker",
    lead: "Goal Clicker is an independent football idle game for your browser. This page describes the project and explains which data the game stores.",
    sections: [
      {
        id: "project",
        heading: "The project",
        paragraphs: [
          "Goal Clicker is offered for free at goalclicker.ch and is being developed all the time. New features, improvements and fixes are added regularly. The rules on these pages describe the current state of the game.",
        ],
      },
      {
        id: "stored-data",
        heading: "What is stored",
        paragraphs: [
          "The game stores only what it needs to play:",
        ],
        list: [
          "As a guest your save is kept in your browser storage on your device, together with small settings such as language and colour scheme.",
          "With an account we store your profile with username and display name, your login and your save in the cloud. When you sign in with Google, the game uses Google sign-in.",
          "In co-op mode other players see your display name and the shared save of the world.",
          "The game does not use analytics or advertising scripts and currently shows no advertising.",
        ],
      },
      {
        id: "control",
        heading: "Your save and your account belong to you",
        paragraphs: [
          "You can back up your save as a file at any time. In the account settings in the game you can delete your profile. This deletes your profile and your save and blocks your login.",
        ],
      },
      {
        id: "read-on",
        heading: "Read on",
        paragraphs: [
          "The guide describes how the game works. Answers to common questions are in the FAQ.",
        ],
      },
    ],
  },
};

export const INFO_PAGES: Record<InfoLang, Record<InfoPageKey, InfoPage>> = { de, en };

/** The other language version of a page, for the language link and the hreflang alternates. */
export function otherLang(lang: InfoLang): InfoLang { return lang === "de" ? "en" : "de"; }
