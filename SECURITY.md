# Privacy and security

- Get permission before recording or sending meeting material to a provider.
  Automatic topic detection is not consent. Use synthetic examples for support.
- Audio capture uses temporary WAV files. Debug recording is off by default.
  Interrupted runs may leave files behind. Cloud ASR receives audio; remote
  reasoning can receive transcript text, corrections and meeting context.
  Writing tools may send drafts. Verify routing and provider policies first.
- The Windows desktop app encrypts selected meeting text fields, not all SQLite
  metadata. Titles, timestamps and some metadata remain visible. Existing
  plaintext records are not retroactively encrypted. Use a new profile for testing.
- An existing ESCOPILOT_MEMORY_KEY takes precedence. Never change it in the
  middle of a database's lifetime. With no supplied key the app generates a
  random key and protects it using Electron safeStorage on Windows. Keep
  escopilot.db.key beside the database, on the original Windows account and PC.
  A copied ZIP is not a backup. Before migration use the packaged emergency
  command or export from the app and protect the resulting files separately.
  The standalone Node recovery script expects a manually configured key.
- Saved provider API keys are protected on Windows. On loading legacy settings,
  plaintext apiKey fields are migrated to this account-bound format. Back up
  older installations privately before upgrading. Existing .env files are
  still plaintext. Protection does not stop software running as your user.
- Treat .env and saved settings as secrets, even when fields are masked in the UI.
  Protect the whole profile, including storage, WAL/SHM, backups, logs, diagnostic
  details and audio. Never share a used portable directory.
- Exports and emergency recovery files are readable plaintext, including files
  written to the Desktop. Keep them out of shared folders and version control.
- Build distributable packages only in a clean checkout. Inspect archives and
  build artifacts separately. Do not distribute local test builds as releases.
- Report vulnerabilities privately to the maintainer using GitHub private
  vulnerability reporting where enabled. Do not attach credentials, personal
  paths, screenshots of real meetings, databases, complete logs or recordings.
  If a credential was disclosed, revoke or rotate it with its provider.

