# Consent note — BlindAssist test session

Read this to every tester (or let them read it) **before** the camera starts. Ask "Do you agree?" and write the answer, the date and an anonymous code (T1, T2, …) in `docs/eval/feedback.json`. Never write a tester's name in the repository.

---

## English

**What this is.** BlindAssist is a university project: a phone app that looks through the camera and answers spoken questions ("What is in front of me?", "What did the sign say?"). We are testing how fast and how correct it is.

**What happens during the test.**

- You hold the phone while moving around one room (the developer's), with the developer next to you the whole time.
- You start questions with the word "Assistant". The app answers out loud. It may also give warnings such as "There may be a closed door ahead."
- The session lasts about 15 minutes, then you fill in a short form (2 minutes).

**This is not a safety device.** The app can be wrong. It never tells you that something is safe, and you must not rely on it to move around. The developer stays next to you and will stop you if needed.

**What is recorded.**

- **Pictures from the camera** (about one per second, only the useful ones). They are stored on the developer's laptop and **deleted automatically after 60 minutes**. Pictures from your session are **not** put in the project files or the report.
- **The text of your questions and the answers** (not your voice). Your voice is turned into text **on the phone**; no audio is recorded or sent anywhere.
- **Timings** (how long each answer took) and your **form answers**, under a code (T1, T2, …), never your name.

**Who sees the pictures.** To answer a question, the app sends up to three recent pictures and the question text to **Anthropic's Claude service** (a paid account). Anthropic does not use data sent through its paid service to train its models; it may keep it for a limited time for safety checks. Please avoid pointing the camera at other people's faces, screens with private information, or documents.

**No face recognition.** The app can notice that "a person" is in the picture. It never tries to find out who the person is, and it blurs the head of every person it notices before the picture is stored.

**You can stop at any time**, without giving a reason. Say "stop" and the developer ends the session. If you ask, everything from your session (pictures, questions, answers, form) is deleted at once.

**Do you agree to take part under these conditions?** ☐ Yes ☐ No

---

## Français

**De quoi s'agit-il ?** BlindAssist est un projet universitaire : une application qui regarde à travers la caméra du téléphone et répond à des questions posées à voix haute (« Qu'y a-t-il devant moi ? », « Que disait le panneau ? »). Nous testons sa rapidité et la justesse de ses réponses.

**Déroulement du test.**

- Vous tenez le téléphone en vous déplaçant dans une seule pièce (celle du développeur) ; le développeur reste à côté de vous tout le temps.
- Vous commencez chaque question par le mot « Assistant ». L'application répond à voix haute. Elle peut aussi donner des avertissements comme « Il y a peut-être une porte fermée devant vous. »
- La séance dure environ 15 minutes, puis vous remplissez un court questionnaire (2 minutes).

**Ce n'est pas un dispositif de sécurité.** L'application peut se tromper. Elle ne vous dira jamais qu'un passage est sûr, et vous ne devez pas vous fier à elle pour vous déplacer. Le développeur reste à côté de vous et vous arrêtera si nécessaire.

**Ce qui est enregistré.**

- **Des images de la caméra** (environ une par seconde, seulement les utiles). Elles sont gardées sur l'ordinateur du développeur et **effacées automatiquement après 60 minutes**. Les images de votre séance **ne sont pas** mises dans les fichiers du projet ni dans le rapport.
- **Le texte de vos questions et des réponses** (pas votre voix). Votre voix est transformée en texte **sur le téléphone** ; aucun son n'est enregistré ni envoyé.
- **Les temps de réponse** et **vos réponses au questionnaire**, sous un code (T1, T2, …), jamais votre nom.

**Qui voit les images ?** Pour répondre, l'application envoie jusqu'à trois images récentes et le texte de la question au **service Claude d'Anthropic** (compte payant). Anthropic n'utilise pas les données envoyées par son service payant pour entraîner ses modèles ; il peut les garder un temps limité pour des contrôles de sécurité. Évitez de filmer le visage d'autres personnes, des écrans avec des informations privées ou des documents.

**Pas de reconnaissance faciale.** L'application peut remarquer qu'« une personne » est sur l'image. Elle n'essaie jamais de savoir qui elle est, et elle floute la tête de chaque personne remarquée avant d'enregistrer l'image.

**Vous pouvez arrêter à tout moment**, sans donner de raison. Dites « stop » et le développeur termine la séance. Sur simple demande, tout ce qui vient de votre séance (images, questions, réponses, questionnaire) est effacé immédiatement.

**Acceptez-vous de participer dans ces conditions ?** ☐ Oui ☐ Non
