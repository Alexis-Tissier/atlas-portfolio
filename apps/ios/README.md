# Atlas iPhone · version de travail 0.0.3

Application native SwiftUI pour iOS 17 et ultérieur. Les cinq onglets sont Accueil,
Positions, Transactions, Performance et Budget. Le bouton de synchronisation se
trouve en haut de l’Accueil. La barre flottante et les actions d’accueil utilisent
Liquid Glass sur iOS 26 et un matériau de remplacement sur iOS plus ancien.
Dans Performance, glisser directement sur une courbe affiche la date et la valeur
enregistrées. Dans une fiche, les achats et ventes sont repérés sur leur séance.
Le prix d’exécution en EUR est affiché séparément du prix de marché ; le PRU n’est
tracé que sur les graphes en EUR et dans la plage affichée.

## Copie de Windows

L’application accepte la copie chiffrée existante (format v1) et le nouvel export
(v2). Pour les onglets enrichis, garder **export_atlas.py** et **mobile_export.py**
dans le même dossier sur le PC. Avec Python 3, depuis ce dossier dans PowerShell :

```powershell
py -m pip install cryptography
py .\export_atlas.py --output .\Atlas-Perso.atlasenc
```

Saisir une phrase secrète unique d’au moins 16 caractères. Le script retrouve
`%APPDATA%\Atlas Portfolio\atlas.sqlite` par défaut, ou accepte `--db` avec un
autre chemin. Il lit une copie cohérente de la base sans la modifier. Placer
uniquement le fichier chiffré dans iCloud Drive ou Fichiers. Dans Atlas,
ouvrir **Accueil → bouton de synchronisation → Importer depuis Fichiers**.

Les fichiers personnels SQLite, CSV et ATLASENC ne doivent pas être publiés.
La phrase n’est enregistrée ni dans la copie ni dans l’application. Les montants
réels sont remasqués par verrouillage quand l’application passe en arrière-plan.
La cotation publique n’est chargée que sur demande depuis une fiche de titre ;
seul le symbole public est envoyé au fournisseur, sans position ni compte.

## Contenu et limites

- Accueil : patrimoine, comptes et biens personnels, inclusion/exclusion importée.
- Positions : lignes ouvertes, cycles clôturés dont les opérations permettent de
  calculer le coût, fiche titre et bougies lorsque la cotation est disponible.
- Transactions : journal, filtres et fiche d’une opération, **sans saisie**.
- Performance : mesures et graphiques par compte, plus-values et flux.
  Les calculs mobiles exploitent les observations réellement exportées.
  Ils ne reconstituent pas les jours ou cotations manquants de Windows.
- Budget : dépenses, revenus, bilan avant/après investissements, catégories, journal.
  L’import de relevés et la modification des catégories restent sur le PC.
- Import manuel, lecture seule. Pas d’écriture de Windows depuis l’iPhone.

Le prototype doit être signé localement (AltStore Classic ou équivalent).
La compilation, la navigation et l’écran peuvent être vérifiés via le workflow
iOS. L’installation sur un appareil, les cotations réelles et un import personnel
restent distincts des tests sur données fictives.
