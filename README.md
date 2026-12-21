# Aevlys AI - Voice DNA

A browser-based public speaking, sales pitching, pronunciation, and voice dictation application.

## Features

- Voice DNA speaking analysis
- English regional accent analysis
- Pronunciation trainer with difficult pitching vocabulary
- Oxford Learner's Dictionaries API lookup through a secure local proxy
- Aevlys AI dictation with filler cleanup, formatting, snippets, and meeting summaries
- AI role-play and practice formats
- Training round history

## Run locally

```powershell
python server.py
```

Open `http://localhost:8000/`.

For Oxford API lookup, set environment variables before starting the server:

```powershell
$env:OXFORD_APP_ID="your_app_id"
$env:OXFORD_APP_KEY="your_app_key"
$env:OXFORD_LANGUAGE="en-gb"
python server.py
```

Microphone and browser speech features require localhost or HTTPS and browser permission.
