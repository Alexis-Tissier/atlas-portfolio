# Synchroniser Atlas Windows vers l’iPhone

1. Dans Atlas Windows, ouvrir **Paramètres → Synchronisation iPhone**.
2. Choisir le dossier iCloud Drive existant (par défaut : **iCloudDrive/Perso** dans le dossier utilisateur Windows). Faire l’initialisation avec **la même phrase que l’export iPhone actuel**. Ne pas la partager.
3. **Activer et publier** écrit `Atlas-Perso.atlasenc`. Dans Atlas iPhone ≥ 0.0.6, onglet **Synchro**, suivre ce même dossier. Si le trousseau contient déjà la phrase correspondante, il n’y a rien à ressaisir.

Atlas publie après une écriture validée de la base (transaction, budget, compte, bien, cours, etc.) et reprend la publication toutes les 10 minutes tant qu’il est ouvert et Windows actif. L’iPhone relit à l’ouverture et pendant l’usage ; iOS décide quand une tâche peut tourner hors de l’app. Le bouton **Publier maintenant** permet de vérifier rapidement. La date Windows confirme l’export dans le dossier local, pas la réception sur l’autre appareil : celle-ci dépend d’iCloud Drive.

La copie chiffrée est remplaçable et ne réécrit jamais la base SQLite. Elle est compatible avec Atlas iPhone et sert à la consultation, pas à restaurer la base complète du PC. Après une erreur, la dernière copie reste intacte ; aucun identifiant, clé ou donnée Atlas ne sont envoyés à un service autre que le dossier iCloud choisi. La phrase est protégée par Windows sur la session qui active la synchro et par le trousseau sur l’iPhone. **Désactiver** efface la phrase côté Windows, sans supprimer le fichier déjà publié.
