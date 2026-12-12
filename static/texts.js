'use strict';
// Every text the participants see, in English and in French: the switch at the top right of the page changes the
// language (app.js). A text with values in it is a function of them. Whatever the language, the five ratings are saved
// under the English names of CHOICES (app.js), so that the answers of both languages count together.
// In French,   is the non-breaking space before : ; and ?.

const TEXTS = {
  en: {
    title: 'Harmonisation rating',
    thanks: 'Thank you for taking the time to participate.',
    intro: ({ pieces, items }) => `You will see ${pieces} melodies, each harmonised in several ways (${items} harmonisations`
      + ' in all), one at a time and in random order. Please rate each harmonisation; you can also explain your rating in a'
      + ' comment.',
    anonymous: 'All answers are anonymous.',
    start: 'Start',
    continue: ({ rated, total }) => `Continue (${rated} / ${total} rated)`,
    newParticipant: 'Someone else rated in this browser: start as a new participant',
    newParticipantQuestion: 'Start as a new participant? The ratings already given in this browser stay saved.',
    admin: 'Administrator page',
    where: ({ melody, melodies, key, harmonisation, harmonisations }) =>
      `Melody ${melody} of ${melodies} (${key}) · harmonisation ${harmonisation} of ${harmonisations}`,
    progress: ({ rated, total }) => `${rated} / ${total} rated`,
    veryGood: 'Very good',
    veryGoodHint: 'few mistakes at most',
    good: 'Good',
    average: 'Average',
    averageHint: 'not great but not terrible',
    belowAverage: 'Below average',
    bad: 'Bad',
    badHint: 'it does not make sense',
    comment: 'Comment (optional): why this rating?',
    previous: '← Previous',
    next: 'Next →',
    pdf: 'Download all the melodies (PDF)',
    pdfPreparing: 'Preparing the PDF…',
    pdfFailed: 'Could not make the PDF.',
    saved: 'Saved',
    ratingNotSaved: 'Could not save this rating. Is the server running?',
    commentNotSaved: 'Could not save the comment. Is the server running?',
    noServer: 'Could not reach the server.',
    noPieces: 'Could not load the pieces. Is the server running?',
    thankYou: 'Thank you',
    allRated: ({ total }) => `You have rated all ${total} harmonisations, and your answers are saved: you can close this`
      + ' page. You can still go back over your answers and change them.',
    left: ({ left, total }) => (left === 1 ? `1 of ${total} harmonisations still needs a rating.`
      : `${left} of ${total} harmonisations still need a rating.`),
    review: 'Review my answers',
    rateRemaining: 'Rate the remaining ones',
    notes: null,  // the note names of keys: the letters
    major: 'major',
    minor: 'minor',
  },
  fr: {
    title: 'Évaluation d’harmonisations',
    thanks: 'Merci de prendre le temps de participer.',
    intro: ({ pieces, items }) => `Vous allez voir ${pieces} mélodies, chacune harmonisée de plusieurs façons (${items}`
      + ' harmonisations en tout), une à la fois et dans un ordre aléatoire. Veuillez évaluer chaque harmonisation ;'
      + ' vous pouvez aussi expliquer votre évaluation dans un commentaire.',
    anonymous: 'Toutes les réponses sont anonymes.',
    start: 'Commencer',
    continue: ({ rated, total }) => `Continuer (${rated} / ${total} évaluées)`,
    newParticipant: 'Quelqu’un d’autre a déjà répondu dans ce navigateur : commencer comme nouveau participant',
    newParticipantQuestion: 'Commencer comme nouveau participant ? Les évaluations déjà données dans ce navigateur'
      + ' restent enregistrées.',
    admin: 'Page d’administration',
    where: ({ melody, melodies, key, harmonisation, harmonisations }) =>
      `Mélodie ${melody} sur ${melodies} (${key}) · harmonisation ${harmonisation} sur ${harmonisations}`,
    progress: ({ rated, total }) => `${rated} / ${total} évaluées`,
    veryGood: 'Très bonne',
    veryGoodHint: 'tout au plus quelques erreurs',
    good: 'Bonne',
    average: 'Moyenne',
    averageHint: 'pas terrible, mais pas catastrophique',
    belowAverage: 'En dessous de la moyenne',
    bad: 'Mauvaise',
    badHint: 'elle n’a pas de sens',
    comment: 'Commentaire (facultatif) : pourquoi cette évaluation ?',
    previous: '← Précédente',
    next: 'Suivante →',
    pdf: 'Télécharger toutes les mélodies (PDF)',
    pdfPreparing: 'Préparation du PDF…',
    pdfFailed: 'Impossible de créer le PDF.',
    saved: 'Enregistré',
    ratingNotSaved: 'Impossible d’enregistrer cette évaluation. Le serveur est-il en marche ?',
    commentNotSaved: 'Impossible d’enregistrer le commentaire. Le serveur est-il en marche ?',
    noServer: 'Impossible de joindre le serveur.',
    noPieces: 'Impossible de charger les mélodies. Le serveur est-il en marche ?',
    thankYou: 'Merci',
    allRated: ({ total }) => `Vous avez évalué les ${total} harmonisations, et vos réponses sont enregistrées : vous`
      + ' pouvez fermer cette page. Vous pouvez encore revoir vos réponses et les modifier.',
    left: ({ left, total }) => (left === 1 ? `1 harmonisation sur ${total} doit encore être évaluée.`
      : `${left} harmonisations sur ${total} doivent encore être évaluées.`),
    review: 'Revoir mes réponses',
    rateRemaining: 'Évaluer celles qui restent',
    notes: { C: 'do', D: 'ré', E: 'mi', F: 'fa', G: 'sol', A: 'la', B: 'si' },
    major: 'majeur',
    minor: 'mineur',
  },
};
