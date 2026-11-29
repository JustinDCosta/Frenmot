# Frenmot

French vocabulary practice that runs in your browser. Save words as you meet them, review each one just before you would forget it, read your own texts with tap-to-look-up, and conjugate any verb offline.

**Use it at [frenmot.web.app](https://frenmot.web.app).** No account, no download. You can also install it from the browser as an app, and it works offline.

![The review screen](docs/review.png)

## What it does

**Review.** Cards are scheduled with the SM-2 method used by Anki: short learning steps for new cards, then intervals in days that grow with each good answer. Grade with the keyboard (1 to 4), undo a grade, and type your answers if you want a stricter test. Cards can ask French first, English first, or both.

**Words.** Add a word in one line (`la maison = house`; the article sets the gender) or with the full form: translation, part of speech, gender, example sentence, notes and tags. Search ignores accents. Import pasted lists, CSV or TSV files, Anki text exports and JSON; export as CSV or JSON. New learners can start with the 300 most frequent French words, each with an example sentence.

**Read.** Paste an article or open a PDF. Tap a word to see its saved translation and review status, or the verb it comes from ("préfère" is *préférer*, présent), with links to WordReference, Reverso Context and Wiktionary. Add it with the sentence it came from as the example. Saved words are underlined by status, conjugated and plural forms included.

![The reader with a word looked up](docs/reader.png)

**Verbs.** Every tense of about 7,000 verbs, computed offline: regular groups with their spelling changes (*nous mangeons*, *j'appelle*, *je préfère*), around 60 irregular verbs and their families, pronominal verbs, and the literary tenses. Type a conjugated form to find its infinitive. During development the tables were compared with the Verbiste data: 6,949 of 6,970 verbs match in every simple tense.

![Conjugation tables for prendre](docs/verbs.png)

**Practice.** Drills that do not move your review dates: choose the meaning, type the French, dictation, masculine or feminine, fill the gap in your own example sentences, and conjugation by person and tense.

**Tutor (optional).** Connect your own API key to ask grammar questions, get your French corrected, or hold a conversation at your level. The same key powers word details, explanations in context, summaries and word suggestions in the reader. Supported: OpenAI, Anthropic, Google Gemini, Mistral, Groq, OpenRouter, and any OpenAI-compatible server such as Ollama or LM Studio. "Load models" in Settings asks the provider for its current models.

## Your data

Everything is stored in your browser, in IndexedDB with a copy in localStorage. There is no server, no analytics and no cookies. Clearing the site's data in your browser deletes everything, so use **Settings → Export backup** now and then. A backup contains your words, progress, texts, chat history, settings and API keys.

When you use the tutor or an assistant button, the text involved goes straight from your browser to the provider you chose, with your key. API keys are obfuscated in storage, not encrypted. See the [privacy page](public/privacy.html) for details.

People who used the earlier version keep their words and progress: the old storage is migrated on first load and left in place.

## Run it locally

No build step and no dependencies. Serve the `public` folder with any static server:

```sh
python -m http.server 8000 --directory public
```

Then open http://localhost:8000. Opening `index.html` straight from disk does not work, because browsers only load ES modules over HTTP.

## Tests

```sh
npm test
```

Node 20 or later. The tests cover the scheduler, migration from the earlier storage format (using state captured from the old app), conjugation and verb-form lookup, word list parsing, statistics, the starter deck, the offline file list, and the provider request code against a local stub server.

## Deploy

`firebase.json` serves `public/` with Firebase Hosting:

```sh
firebase deploy --only hosting
```

Any static host works: upload the contents of `public/`.

## Layout

```
public/
  index.html          app shell
  css/app.css         all styles
  js/main.js          routing and navigation
  js/lib/             logic: storage, scheduling, conjugation, parsing, providers
  js/views/           one module per screen
  verbs.json          infinitives and their conjugation group
  data/starter.json   the 300-word starter deck
  sw.js               offline cache
tests/                node --test suites
docs/                 screenshots for this file
```

## Credits

- Starter deck frequencies: [Lexique 3.83](http://www.lexique.org/) by Boris New and Christophe Pallier (CC BY-SA 4.0). Translations and examples were written for Frenmot.
- Fonts: [Inter](https://rsms.me/inter/) by Rasmus Andersson and [Newsreader](https://github.com/productiontype/Newsreader) by Production Type (SIL Open Font License), used where Apple's system fonts are not available.
- PDF reading: [PDF.js](https://mozilla.github.io/pdf.js/) by Mozilla (Apache 2.0), loaded from cdnjs when you first open a PDF.

## License

[MIT](LICENSE)
