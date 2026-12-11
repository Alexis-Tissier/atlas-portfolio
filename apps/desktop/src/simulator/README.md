# Prévisionnel Atlas Windows
Interface React intégrée à Atlas, avec son thème, sa navigation et les mêmes
composants. Aucune page embarquée, aucun serveur, aucune ressource distante.
Le graphique utilise la dépendance locale Chart.js et le curseur donne les valeurs
exactes à l’année sélectionnée, aussi au clavier.

Le moteur JavaScript est extrait du moteur 0.1.24 sans modification des calculs,
derrière une interface TypeScript. Les tests comparent quatre portefeuilles
fictifs et trois trajectoires chacun contre les résultats de l’ancienne version.
Le préremplissage relit les mêmes comptes, positions et biens Atlas; les soldes
en devises non convertis sont signalés, les montants hors rendement et dettes
sont distincts. Aucune écriture de scénario dans le portefeuille ni dans les
anciennes préférences. En mode confidentialité, aucun montant ou graphique
n’est rendu et le scénario reste en mémoire. Les copies A/B sont indépendantes
et limitées à la session. Les taux et règles fiscales restent des hypothèses
illustratives, non personnalisées et non garanties.
