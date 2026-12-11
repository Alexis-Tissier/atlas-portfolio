# Prévisionnel Windows · simulateur patrimonial
Le document de simulation se construit au développement/au build depuis `source.html`,
`runtime.js` et `theme.css` avec Chart.js 4.4.1 et Tailwind CSS 3.4.17 verrouillés par npm.
Le fichier généré n'est pas conservé dans Git. Dans l'installateur, tout est embarqué
et le simulateur n'établit aucune connexion.

Le WebView hôte affiche le document dans un iframe opaque (`allow-scripts` uniquement).
Les deux scripts locaux portent des hashes CSP, aucune ressource distante ou liaison
native n'est nécessaire. L'hôte initialise le simulateur avec 13 nombres de centimes
et un numéro de protocole ; jamais de nom ni de clé de compte, aucun retour.
Les trois parcours sont des exemples. Les copies A/B, les paliers, et les événements
ne sont conservés que pendant la session. La confidentialité masque le cadre
sans supprimer le scénario en cours ; aucun préremplissage n'est envoyé en mode privé.

L'origine du capital est Atlas au moment de la lecture, limitée aux comptes et biens
inclus dans le patrimoine. Les types non modélisés, les biens, les immeubles existants
et les dettes sont séparés du capital productif. Les soldes en devise ne sont pas
mélangés aux euros ; les positions reprennent la valeur EUR enregistrée par Atlas.
La fiscalité, le rendement, l'ancienneté fiscale, les plafonds et la rente sont des
hypothèses de simulation non personnalisées et non garanties. Aucune valeur n'est
écrite en base ou dans les anciennes préférences du prévisionnel.
