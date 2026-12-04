# Atlas iOS — prototype 0.0.1

Application SwiftUI native iOS 17+, quatre onglets, données fictives au premier lancement.
Pas de serveur ni de CloudKit, ni de compte payant nécessaire pour l'essai. iCloud Drive est
un transport de fichier choisi via le sélecteur Fichiers d'iOS. L'IPA est non signé :
SideStore doit signer et installer sur l'appareil (compte gratuit, renouvellement 7 jours).
L'installation réelle doit être vérifiée sur l'iPhone.

## Essai sans données réelles
Télécharger l'IPA et Atlas-Demo.atlasenc depuis la prépublication iOS.
Signer l'IPA via SideStore, mettre le fichier fictif dans iCloud Drive, ouvrir Atlas >
Synchro > Importer depuis Fichiers. Phrase publique : atlas-demo-2026.
Vérifier le total fictif de 1 200 EUR, le budget, le verrouillage, puis rouvrir
la copie enregistrée en mode avion.

## Export local Windows / Linux (après validation du test)
Installer Python 3 puis `python -m pip install cryptography`.
Exécuter localement `python export_atlas.py --output "CHEMIN_ICLOUD/Atlas/atlas-sync.atlasenc"`.
La phrase secrète est demandée sans écho; utiliser une phrase longue et unique.
Le fichier d'origine SQLite n'est jamais écrit : connexion mode=ro et backup SQLite en mémoire.
Le fichier exporté est un instantané réduit, pas une sauvegarde complète; il ne contient
ni notes, ni références bancaires, ni transactions de bourse détaillées.
Les catégories de budget affichées sont les catégories enregistrées (pas le calcul complet du moteur Windows).
Le total correspond aux comptes inclus et aux positions valorisées en EUR;
l'historique est celui des snapshots enregistrés, pas une reconstruction.
Pas de modification des soldes ni d'écriture sur Windows depuis iOS.
Import manuel uniquement, pas de synchro automatique ni bidirectionnelle.
La copie locale iOS est stockée chiffrée dans SQLite, exclue de la sauvegarde iCloud du système;
la phrase est redemandée pour ouvrir et après passage en arrière-plan.
Ne jamais déposer sur GitHub un fichier personnel, même chiffré.
Changement de phrase non géré dans ce prototype; ne pas mélanger les copies de démonstration et personnelles
dans la même installation (la première copie importée fixe la phrase pour les mises à jour).
Format: ATLAS01 + sel aléatoire 16 octets + nonce 12 octets + AES-256-GCM ciphertext/tag.
PBKDF2-HMAC-SHA256 600 000 itérations. Authentification du magic. Aucun secret sur GitHub.
