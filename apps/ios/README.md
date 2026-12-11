# Atlas iPhone · version de travail 0.0.7

Application native SwiftUI pour iOS 17 et ultérieur. Les cinq onglets sont Accueil,
Positions, Transactions, Performance et Budget. Le bouton de synchronisation se
trouve en haut de l’Accueil. La barre flottante et les actions d’accueil utilisent
Liquid Glass sur iOS 26 et un matériau de remplacement sur iOS plus ancien.
Dans Performance, glisser directement sur une courbe affiche la date et la valeur
enregistrées. Dans une fiche, les achats et ventes sont repérés sur leur séance.
Le prix d’exécution en EUR est affiché séparément du prix de marché ; le PRU n’est
tracé que sur les graphes en EUR et dans la plage affichée.

Les cinq écrans ont des compositions distinctes : aperçu du patrimoine, liste
des positions et des cycles clôturés, journal daté avec filtres, grand graphique
de performance multi-comptes, bilan du mois et catégories dépliables.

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
La copie est chiffrée. Après le premier déverrouillage, Atlas conserve la phrase
dans le trousseau iOS, accessible seulement sur cet iPhone quand il est
déverrouillé. Atlas rouvre automatiquement la copie, même après un redémarrage
de l’app. Un écran de confidentialité masque les montants dans le sélecteur
d’apps. Le verrouillage manuel efface cette phrase ; il ne supprime pas la copie.
La cotation publique n’est chargée que sur demande depuis une fiche de titre ;
seul le symbole public est envoyé au fournisseur, sans position ni compte.

## Contenu et limites

- Accueil : patrimoine, comptes et biens personnels, inclusion/exclusion importée.
- Positions : lignes ouvertes, cycles clôturés dont les opérations permettent de
  calculer le coût, fiche titre et bougies lorsque la cotation est disponible.
- Transactions : journal, filtres et fiche d’une opération, **sans saisie**.
- Performance : mesures et graphiques par compte, plus-values et flux.
  Le nouvel export comble les trous avec la même reconstitution que le PC,
  à partir des prix en euros et des transactions réconciliées déjà dans la base.
  Les jours impossibles à valoriser ne sont pas inventés.
  Il faut refaire l’export PC pour enrichir une copie déjà importée.
- Budget : dépenses, revenus, bilan avant/après investissements, catégories, journal.
  L’import de relevés et la modification des catégories restent sur le PC.
- Lecture seule. Pas d’écriture dans Windows depuis l’iPhone.
- Suivi d’un export iCloud : ouvrir **Accueil → Synchroniser**, conserver le
  même nom de fichier et sélectionner son dossier via Fichiers. Atlas peut aussi
  mémoriser le fichier importé, mais le dossier est recommandé si le fichier est
  remplacé atomiquement sous le même nom. Vérification immédiate au premier
  plan, puis toutes les dix minutes tant que l’app est active. Les tentatives
  d’arrière-plan sont opportunistes, jamais cadencées à la minute par iOS.
  Le téléchargement est gardé chiffré, puis vérifié au déverrouillage. Un échec ou
  un ancien export ne remplace jamais la dernière copie authentifiée. La phrase
  ne reste en mémoire que pendant la session déverrouillée.

Le prototype doit être signé localement (AltStore Classic ou équivalent).
La compilation, la navigation et l’écran peuvent être vérifiés via le workflow
iOS. L’installation sur un appareil, les cotations réelles et un import personnel
restent distincts des tests sur données fictives.
