# Guide de Parole libre

Installez Parole libre sur Windows, composez vos messages et choisissez le mode de sélection qui vous convient.

## Installation

1. Téléchargez le paquet depuis la page [Télécharger Parole libre](https://parole-libre-camembert.gaetanof.chatgpt.site/#telecharger). Il est prévu pour Windows 11 et Windows 10 22H2 sur processeur x64.
2. Pour le paquet ZIP, faites un clic droit sur l’archive, choisissez **Extraire tout**, puis ouvrez **ParoleLibre.exe** dans le dossier extrait. Si votre téléchargement est un installateur EXE, ouvrez-le et suivez ses étapes.
3. Si Windows signale que WebView2 est absent, installez le [runtime Microsoft Edge WebView2](https://developer.microsoft.com/fr-fr/microsoft-edge/webview2/#download-section), puis rouvrez Parole libre.

Le texte est vide à la première ouverture. Parole libre utilise par défaut la prédiction de mots de Windows en français. Vous pouvez télécharger un modèle facultatif dans **Réglages → Suggestions**. Ensuite, le modèle calcule sur votre appareil.

Ce guide décrit les fonctions des sources actuelles. La version installée est indiquée dans **À propos**. Pour construire l’application depuis les sources, suivez les [instructions de compilation sur GitHub](https://github.com/gfichera/parole-libre#construire-linstallateur).

## Menu du haut

Pour afficher le menu, maintenez le pointeur dans les 80 premiers pixels en haut de la fenêtre. Par défaut, le menu apparaît après 2 secondes. Il reste visible tant que le pointeur se trouve dans cette zone ou sur le menu. Une fois le pointeur sorti, il se masque après 2 secondes. Le menu se superpose à la fenêtre et les deux délais se règlent dans **Général**.

- **Liste des textes**. Ouvre un brouillon ou crée un brouillon vide avec **Nouveau texte…**.
- **Supprimer le texte actif**. La corbeille rouge à côté de la liste retire le brouillon sélectionné après confirmation. Si vous supprimez le dernier brouillon, un texte vide s’ouvre.
- **Orthographe**. Vérifie le mot que vous venez de saisir après un espace ou un signe de ponctuation. Le moteur choisi dans **Suggestions** effectue la correction. Les mots commençant par une majuscule et les mots personnels sont protégés.
- **Grammaire IA**. Active la vérification des phrases avec Qwen et affiche le bouton **Corriger** à droite du texte.
- **Lettres**. Change le mode d’affichage des lettres possibles. Les quatre modes sont décrits dans [Claviers et voyelles](https://parole-libre-camembert.gaetanof.chatgpt.site/documentation.html#clavier).
- **Indicateur des moteurs**. Affiche le moteur utilisé. Le voyant vert indique un calcul en cours.
- **Rétablir**. Refait la dernière modification annulée dans le brouillon actif.
- **Messages rapides**. Ouvre les réponses **Oui** et **Non**, les phrases par catégorie et l’**Historique**. Choisir une phrase l’insère au curseur. Choisir un message de l’historique remplace le texte actif. **Effacer l’historique** retire les messages lus après confirmation. **Retour au clavier** ramène à la saisie.
- **Mode sombre**. Bascule entre les thèmes clair et sombre.
- **Zoom**. Agrandit ou réduit l’interface de 50 à 200 % par pas de 2 points. Le curseur applique le zoom au relâchement.
- **Plein écran**. Masque la barre de titre et la barre des tâches Windows. Activez de nouveau le bouton pour retrouver la fenêtre.
- **Pause du survol**. Suspend ou reprend l’activation automatique des boutons au survol.
- **Réglages**. Ouvre les onglets **Général**, **Clavier** et **Suggestions**.
- **À propos**. Affiche la version installée, sa date de compilation et les coordonnées de l’auteur.
- **Documentation**. Ouvre ce guide dans votre navigateur.
- **Répétition**. Choisit entre **Inactive**, **1 répétition** et **Infinie**.
- **Lancer le balayage**. Démarre ou suspend le balayage et ouvre la liste des zones.

## Zone de texte

Saisissez votre message dans la zone de texte ou avec les touches à l’écran. Les suggestions de mots s’affichent sous le message, sur une ligne qui reste visible même lorsqu’elle est vide.

### Les quatre boutons à gauche

- **Lire à voix haute**. Lit tout le brouillon actif avec la voix choisie dans **Réglages → Général → Voix française**. Le même bouton arrête la lecture en cours.
- **Copier**. Place tout le brouillon dans le presse-papiers.
- **Annuler**. Rétablit le texte avant sa dernière modification. Le bouton **Rétablir** dans le menu refait la modification.
- **Vider le message**. Efface le contenu du brouillon actif et conserve son entrée dans la liste. Vous pouvez annuler l’effacement.

### Le bouton Corriger à droite

Choisissez et téléchargez un modèle Qwen dans **Réglages → Suggestions → Correction des phrases**, puis activez **Grammaire IA**. **Corriger** vérifie la phrase au curseur et applique la correction proposée. Sans curseur placé, il traite la dernière phrase, même inachevée. La vérification automatique en fin de phrase prépare une correction à appliquer avec le bouton. **Annuler** permet de revenir au texte précédent.

## Claviers et voyelles

Les dispositions **AZERTY direct** et **QWERTY direct** affichent les 26 lettres et quatre signes `.` `,` `'` `?`. Les sous-menus donnent accès aux accents, aux chiffres et aux autres signes.

Dans la barre du haut, le bouton **Lettres** alterne entre quatre modes.

- **Toutes** affiche le clavier habituel.
- **Grisées** désactive les lettres qui ne peuvent pas continuer le mot en cours.
- **Agrandies** affiche les lettres possibles de A à Z et agrandit leurs touches.
- **Deux lignes** affiche les lettres possibles de A à Z, suivies des quatre signes. Les touches ont la même largeur.

Dans **Réglages → Clavier → Disposition du clavier**, le nombre maximal de colonnes du mode **Deux lignes** se règle de 2 à 15, avec 8 par défaut. La largeur correspond au nombre choisi, même si certaines colonnes restent vides. Si les touches dépassent la capacité des deux rangées, le clavier classique prend temporairement le relais.

Dans les mêmes réglages, **Couleur des voyelles** propose le bleu, le turquoise, le violet, l’orange et le rose. La couleur choisie distingue aussi les voyelles accentuées, **æ** et **œ**.

### Commandes et sous-menus du clavier

- **Maj.** applique la majuscule au caractère suivant. Une deuxième activation ou un maintien la verrouille. Une nouvelle activation la désactive.
- **Espace** insère un espace. **Effacer** retire le caractère précédent. **Effacer le mot** retire le mot en cours ou le mot précédent.
- **Rester dans le sous-menu** garde le groupe ouvert après une frappe. **Retour au tableau** revient au clavier principal. **Précédente** et **Suivante** parcourent les pages de touches lorsque le clavier est paginé.

## Suggestions de mots et de phrases

Choisissez un mot proposé sous la zone de texte pour compléter la saisie. Dans **Réglages → Suggestions**, vous pouvez régler le nombre de lettres à saisir de 0 à 3 et la longueur minimale des mots proposés de 4 à 7 caractères. Vous pouvez aussi régler leur nombre, leur ordre et l’ajout automatique d’un espace. Un seuil de zéro lettre propose le prochain mot avant de commencer à le taper.

### Insérer une phrase ou quelques mots

Activez **Suggestions de phrase fixes** pour afficher les propositions à droite du clavier. Le maximum est réglable de 1 à 40, avec 20 par défaut. Cliquez ou survolez le dernier mot à garder, ou faites glisser le pointeur jusqu’à ce mot, pour insérer le début de la proposition. Les propositions se mettent à jour après l’insertion.

## Survol et répétition

Dans **Réglages → Clavier**, activez le survol. Le **Délai de prise en compte du survol** attend par défaut 0,5 seconde avant de démarrer l’anneau d’activation. Les suggestions ont leur propre délai de remplissage. **Pause du survol**, en haut, suspend l’activation automatique.

Si vous quittez une touche après avoir atteint le **Seuil de reprise du survol**, l’anneau reprend là où il s’est arrêté à condition de revenir pendant le **Délai de reprise du survol**. Le seuil vaut 50 % et le délai 0,5 seconde par défaut. Un délai de 0 seconde désactive la reprise.

Le bouton **Répétition** propose trois modes **Inactive**, **1 répétition** et **Infinie**. Maintenez le clic ou le survol sur une touche compatible. Le délai avant la première répétition et l’intervalle entre les répétitions se règlent séparément.

## Balayage

1. Choisissez **Lancer le balayage**, puis suivez l’explication qui s’affiche.
2. Choisissez une zone dans la barre du haut parmi **Menu**, **Message**, **Mots**, **Clavier** et **Édition**. Le panneau de phrases fixe ajoute les zones **Phrases** et **Accepter**.
3. Appuyez sur **Espace** quand la commande souhaitée est surlignée. **Échap** revient au choix des zones, puis met le balayage en pause.

Dans les messages rapides, le balayage propose les zones **Menu** et **Messages rapides**. Pour confirmer la suppression d’un brouillon au balayage, choisissez **Annuler** ou **Supprimer** dans la fenêtre de confirmation.

## Réglages et profils

Dans la liste **Configuration**, choisissez un profil pour charger ses réglages. Pour en créer un, choisissez **Nouvelle configuration…**, saisissez le **Nom de la configuration**, puis activez **Sauvegarder**. Avec un profil existant, ce bouton y copie les réglages actifs.

### Général

- **Démarrer avec Windows**. Ouvre Parole libre à l’ouverture de votre session Windows.
- **Démarrer en plein écran**. Ouvre directement l’application sans barre de titre ni barre des tâches.
- **Mise à jour automatique**. Télécharge les mises à jour disponibles sur GitHub et les applique à la fermeture normale de l’application.
- **Vérifier maintenant**. Lance une recherche de mise à jour et affiche son résultat.
- **Reprendre mes brouillons au prochain démarrage**. Enregistre les brouillons sur cet appareil et les rouvre au prochain lancement.
- **Colorer les mots et les phrases**. Affiche en rouge les mots qui commencent par une minuscule et sont absents du lexique et du dictionnaire personnel. Une phrase validée par Grammaire IA s’affiche en vert.
- **Ponctuation automatique**. Ajuste les espaces autour des signes tapés, par exemple en retirant l’espace avant une virgule et en ajoutant un espace après.
- **Barre de menu toujours visible**. Garde le menu affiché en haut de la fenêtre.
- **Bip à chaque activation**. Fait entendre un bip lorsqu’une commande s’active.
- **Surlignage à chaque activation**. Fait brièvement ressortir la touche activée.
- **Durée du surlignage**. Règle la durée du surlignage de 0 à 8 secondes par pas de 0,1 seconde.
- **Durée de confirmation de la copie**. Règle le temps pendant lequel le bouton Copier confirme la copie. Le réglage va de 0 à 8 secondes par pas de 0,1 seconde.
- **Délai d’apparition du menu**. Temps à passer en haut de la fenêtre pour afficher le menu. Il se règle de 0 à 8 secondes, avec 2 secondes par défaut.
- **Délai de masquage du menu**. Temps avant le masquage après la sortie du menu et de sa zone d’apparition. Il se règle de 0 à 8 secondes, avec 2 secondes par défaut.
- **Voix française**. Choisit la voix parmi celles installées sur l’appareil.

### Clavier

- **Activation au survol**. Active une touche quand le pointeur reste dessus assez longtemps.
- **Délai de prise en compte du survol**. Temps avant que l’anneau démarre, de 0 à 8 secondes par pas de 0,1 seconde. La valeur par défaut est 0,5 seconde.
- **Délai avant activation**. Temps de remplissage de l’anneau des touches, de 0,1 à 8 secondes, avec 1 seconde par défaut. Les suggestions ont leur propre réglage.
- **Délai de reprise du survol**. Temps disponible pour revenir sur une touche et reprendre une progression conservée. Il vaut 0,5 seconde par défaut. À 0 seconde, le minuteur repart à zéro.
- **Seuil de reprise du survol**. Progression minimale pour conserver l’anneau. Il se règle de 0 à 100 % par pas de 5 points, avec 50 % par défaut.
- **Délai avant répétition**. Temps qui suit la première frappe avant de répéter la touche. Il se règle de 0,1 à 4 secondes.
- **Intervalle entre les répétitions**. Temps entre deux frappes successives en répétition infinie. Il se règle de 0,1 à 8 secondes.
- **Disposition du clavier**. Déplie les choix d’agencement, de dimensions et de couleur qui suivent.
- **Agencement des groupes**. Choisit entre **Alphabétique**, **AZERTY français par groupes**, **AZERTY direct** et **QWERTY direct**.
- **Hauteur des touches**. Règle la hauteur de référence de 64 à 160 pixels par pas de 8. La hauteur s’adapte à l’espace disponible.
- **Nombre maximal de colonnes en mode Deux lignes**. Fixe la largeur des touches et la capacité des deux rangées. Le réglage va de 2 à 15 colonnes, avec 8 par défaut.
- **Couleur des voyelles**. Choisit entre le bleu, le turquoise, le violet, l’orange et le rose. La couleur par défaut est le bleu.
- **Menu des groupes et touches des sous-menus**. Règle séparément le nombre de **Colonnes** et de **Lignes**, de 1 à 12 ou en mode **Auto**. Les dispositions directes utilisent ces dimensions pour leurs sous-menus.
- **Temps par touche**. Durée de surbrillance de chaque touche pendant le balayage, de 0,1 à 8 secondes.

### Suggestions

- **Attente avant les suggestions de mots**. Délai avant de demander au moteur de nouvelles suggestions de mots, de 0 à 8 secondes.
- **Attente avant les suggestions de phrases**. Délai avant de demander de nouvelles propositions de phrases, de 0 à 8 secondes.
- **Délai avant de vérifier la grammaire**. Attente avant la vérification automatique d’une phrase terminée, de 0 à 8 secondes.
- **Ajouter un espace après une suggestion**. Ajoute un espace après une suggestion insérée à la fin du message.
- **Taille du texte des suggestions**. Choisit entre **Petite**, **Moyenne** et **Grande**.
- **Hauteur des boutons de suggestion**. Réglage indépendant de la taille du texte, de 28 à 160 pixels.
- **Largeur minimale des suggestions**. Fixe une largeur minimale de 0 à 480 pixels. À 0 pixel, chaque bouton s’adapte au mot.
- **Délai de survol des suggestions**. Temps de remplissage de l’anneau sur les propositions, de 0,1 à 8 secondes par pas de 0,1 seconde.
- **Suggestions et correction des mots**. Choisit la prédiction de Windows, Qwen 2.5 de 0,5 B ou 1,5 B, ou CamemBERTv2.
- **Correction des phrases**. Choisit Qwen 2.5 de 0,5 B ou 1,5 B. Le moteur de phrases peut fonctionner en même temps que celui des mots.
- **Télécharger le modèle et Effacer le modèle téléchargé**. Ajoute ou retire les fichiers du modèle choisi. Le nom indique sa taille. Un modèle choisi pour deux usages partage les mêmes fichiers.
- **Calcul des modèles locaux**. Préfère le processeur (**CPU**) ou la carte graphique (**GPU**) pour le calcul des modèles téléchargés.
- **Ordre des suggestions**. **Par défaut** suit l’ordre du moteur. **Par fréquence** classe les mots proposés du plus courant au moins courant.
- **Lettres à saisir avant une suggestion de mot**. Seuil de 0 à 3 lettres. À 0, les suggestions peuvent apparaître avant de commencer un mot.
- **Longueur minimale d’un mot suggéré**. Filtre les mots plus courts que la limite choisie, de 4 à 7 caractères. Les mots plus longs peuvent toujours apparaître.
- **Nombre maximal de suggestions**. Limite de 1 à 10 suggestions de mots affichées.
- **Nombre de phrases proposées**. Limite de 1 à 40 propositions, avec 20 par défaut.
- **Suggestions de phrase fixes**. Affiche les propositions de phrases dans le panneau à côté du clavier.
- **Largeur du clavier**. Détermine la part de l’espace réservée au clavier, de 25 à 75 %. Le séparateur vertical permet aussi de régler cette largeur à la souris.
- **Espace entre les colonnes**. Règle la séparation entre le clavier et le panneau de phrases, de 0 à 96 pixels.
- **Afficher le contexte dans les phrases proposées**. Affiche le début de phrase déjà saisi dans chaque proposition.
- **Mots personnels**. Ajoute un mot par ligne. Ces mots apparaissent en priorité dans l’ordre saisi.
- **Mots à masquer**. Retire un mot par ligne des suggestions, même s’il figure parmi les mots personnels.
