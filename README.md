# Parole libre pour Windows

Parole libre est un clavier de communication avec prédiction de mots en français, suggestions de phrases et lecture à voix haute. Le clavier s’utilise au clic, au survol ou par balayage.

[Téléchargements Windows](https://github.com/gfichera/parole-libre/releases) · [Guide en ligne](https://parole-libre-camembert.gaetanof.chatgpt.site/documentation.html) · [Référence des commandes et réglages](GUIDE.md)

L’installateur vise Windows 11 et Windows 10 22H2 sur processeur x64. Il contient le clavier et les dépendances .NET, WebView2, Visual C++ et llama.cpp. Les poids des modèles facultatifs se téléchargent depuis les réglages.

Par défaut, Parole libre utilise la prédiction de texte en français de Windows. Le lexique de fréquence complète les résultats. Dans **Réglages → Suggestions**, chaque configuration peut choisir le moteur, le seuil de lettres, la taille et le nombre des suggestions, les mots prioritaires et les mots masqués.

Le seuil **0 lettre** propose le prochain mot dès le début du message et dans les espaces entre les mots. La hauteur des boutons de suggestion se règle de **28 à 160 px** indépendamment de la taille du texte. Leur largeur minimale se règle de **0 à 480 px**. À 0 px, chaque bouton s’adapte à la longueur du mot.

Dans **Réglages → Clavier**, le **Délai de prise en compte du survol** fixe la durée à passer sur un bouton avant le démarrage de l’anneau d’activation. Il se règle de **0 à 8 secondes** par pas de **0,1 s**, avec **0,5 s** par défaut. À **0 s**, l’anneau démarre dès le survol. Le délai s’applique au clavier comme aux suggestions.

Le **Délai de survol des suggestions** fixe le temps de remplissage de l’anneau pour les propositions et les mots du bandeau d’insertion. Il se règle de **0,1 à 8 secondes** par pas de 0,1 seconde. Lors de la mise à jour d’un profil existant, ce délai reprend initialement celui du clavier. Dans **Réglages → Clavier**, le **Délai de reprise du survol** conserve la progression si tu reviens sur le même bouton assez vite. La valeur par défaut est de **0,5 s**. Les boutons **−** et **+** ajustent le délai par pas de **0,1 s**. À **0 s**, chaque survol reprend à zéro.

Le **Seuil de reprise du survol** fixe la progression minimale que l’anneau doit atteindre pour que le survol puisse reprendre. Il se règle de **0 à 100 %** par pas de **5 points**, avec **50 %** par défaut. À **0 %**, toute progression amorcée peut être reprise pendant le délai prévu.

Dans **Ordre des suggestions**, **Par défaut** suit l’ordre du moteur. **Par fréquence** classe les mots proposés d’après le lexique. Les mots personnels gardent leur priorité.

L’option **Ajouter un espace après une suggestion** est activée par défaut. Elle ajoute un espace après un mot ou une phrase insérés en fin de message et s’applique au clic, au survol et au balayage. Elle est enregistrée par profil.

Dans **Réglages → Suggestions**, active **Suggestions de phrase fixes** pour afficher les propositions à droite du clavier. Choisis le dernier mot à insérer en cliquant, en survolant ou en glissant. Les propositions s’affichent et s’insèrent sans ponctuation ajoutée. La liste se met à jour après l’insertion. Après une insertion partielle, le reste de la phrase apparaît au-dessus des propositions. Le **Nombre de phrases proposées** se règle de 1 à 40 par profil, avec 20 par défaut.

Chaque proposition utilise toute la largeur de sa ligne. Les phrases longues peuvent revenir à la ligne dans leur encadré. Fais glisser le séparateur ou règle **Largeur du clavier** pour répartir les deux colonnes. **Espace entre les colonnes** règle leur écart en pixels. Dans une fenêtre très étroite, le panneau passe sous le clavier. **Afficher le contexte dans les phrases proposées** affiche le début de phrase déjà saisi dans chaque proposition. Ces choix sont conservés par profil.

Le nombre de rangées affichées s’adapte à la hauteur de la fenêtre. Quand le clavier ou les phrases proposées occupent plusieurs pages, utilise **Précédente** et **Suivante** ou les commandes équivalentes dans la liste des phrases. Le numéro de page indique où tu en es. Dans une fenêtre très petite ou très zoomée, les zones internes peuvent encore défiler pour garder leurs commandes accessibles.

Survole la zone de 80 pixels de haut au bord supérieur de la fenêtre pour afficher la barre de menu. Elle se superpose au contenu. Dès que le pointeur a quitté à la fois le menu et la zone de 80 pixels, la barre se masque. Par défaut, les deux délais sont de deux secondes. Les icônes du menu et des commandes du message ont une infobulle qui indique leur action.

Le bouton **Répétition** passe par trois modes. **Inactive** déclenche une seule frappe. **1 répétition** ajoute une frappe si le clic ou le survol est maintenu pendant le délai configuré. **Infinie** continue à la vitesse choisie jusqu’au relâchement du clic ou au déplacement du pointeur hors de la touche. Le mode est enregistré avec les réglages du profil.

**Lancer le balayage** affiche les zones **Menu**, **Message**, **Mots**, **Clavier** et **Édition** dans la barre du haut. Le panneau fixe ajoute les zones **Phrases** et **Accepter**. La barre reste visible pendant le balayage de ses commandes. La touche **Espace** active l’élément surligné. Dans **Phrases**, le mot surligné détermine jusqu’où insérer la proposition. **Échap** revient au choix des zones, puis met le balayage en pause.

Le bouton **Messages rapides**, dans la barre du haut, ouvre une page avec les réponses **Oui** et **Non**, huit catégories de phrases et l’**Historique** des messages lus. Choisir une phrase l’insère au curseur et ramène au clavier. Sélectionner un message dans l’historique remplace le texte en cours. **Retour au clavier** permet de revenir à la saisie. Dans cette page, le balayage propose les zones **Menu** et **Messages rapides**.

Dans **Réglages → Suggestions**, choisis le moteur **Suggestions et correction des mots** parmi Windows, **Qwen 2.5 · 0,5 B** (491 Mo), **Qwen 2.5 · 1,5 B** (1,12 Go) et **CamemBERTv2** (447 Mo). Pour la **Correction des phrases**, choisis une des deux tailles de Qwen. Les deux moteurs peuvent rester chargés et calculer en même temps. Si les deux choix utilisent le même Qwen, l’application partage un seul chargement. Les modèles se téléchargent à la demande. **Effacer le modèle téléchargé** libère son espace disque pour les deux usages. Le calcul se fait sur cet ordinateur, sur le CPU ou sur un GPU compatible Vulkan pour Qwen, DirectML pour CamemBERTv2. Les fonctions de mots utilisent Windows pendant le téléchargement ou en cas d’échec du modèle. La barre de menus affiche les moteurs en activité.

Le bouton **Orthographe** active la correction avec le moteur de mots choisi. Elle vérifie le mot à la frappe d’un espace ou d’un signe de ponctuation. Les mots commençant par une majuscule et le dictionnaire personnel sont conservés. Une correction peut être annulée. Les délais de la barre de menus et de la confirmation de copie se règlent dans **Général**, les délais de calcul se règlent dans **Suggestions**, et les délais de survol, de répétition et de balayage se règlent dans **Clavier**. Le pas est de 0,1 seconde.

Dans **Suggestions**, règle séparément le nombre de lettres à saisir (0 à 3) et la longueur minimale des mots proposés (4 à 7 caractères). Avec un minimum de 7, les mots de 7 caractères ou plus peuvent apparaître.

Dans **Général**, coche **Colorer les mots et les phrases**. Le lexique français intégré et ton dictionnaire personnel servent à repérer les mots inconnus. Ils s’affichent en rouge lorsqu’ils commencent par une minuscule. Grammaire IA colore une phrase entière en vert lorsqu’elle la valide ou lorsque tu appliques sa correction. Une modification dans la phrase retire le vert jusqu’à la prochaine validation.

Le bouton **Lettres** dans la barre de menu fait défiler **Toutes**, **Grisées**, **Agrandies** et **Deux lignes**. Les modes **Agrandies** et **Deux lignes** affichent les lettres par ordre alphabétique. En **Deux lignes**, les signes `.`, `,`, `'` et `?` suivent les lettres. Dans **Réglages → Clavier → Disposition du clavier**, le maximum de colonnes se règle de **2 à 15**, avec **8** par défaut. La largeur des touches correspond à ce maximum, même si certaines colonnes restent vides. Si les touches sont trop nombreuses, le clavier classique s’affiche jusqu’à ce qu’elles tiennent sur deux rangées.

Le bouton **Grammaire IA** active la vérification d’une phrase entière avec le Qwen choisi pour les phrases. Le modèle sélectionné par défaut est **Qwen 2.5 · 1,5 B**. La vérification démarre après un point, un point d’interrogation, un point d’exclamation, des points de suspension ou un retour à la ligne. **Corriger**, à droite du texte, vérifie la phrase au curseur et applique la correction quand elle est disponible. Sans curseur placé, le bouton corrige la dernière phrase, même inachevée. La vérification automatique en fin de phrase prépare la correction et attend une activation du bouton pour l’appliquer. **Annuler** rétablit le texte précédent. Les mots commençant par une majuscule, les nombres et le dictionnaire personnel sont conservés. Le délai se règle dans **Suggestions**.

Dans **Réglages → Général**, tu peux ouvrir Parole libre avec ta session Windows, démarrer directement en plein écran et activer les mises à jour automatiques. Une mise à jour disponible est téléchargée depuis la publication GitHub officielle, vérifiée, puis installée à une fermeture normale de l’application. **Vérifier maintenant** permet de consulter la version disponible. **Reprendre mes brouillons au prochain démarrage** conserve les textes sur cet appareil.

Dans le menu du haut, choisis le texte actif ou **Nouveau texte…**. La corbeille à côté de la liste permet de **Supprimer le texte actif** après confirmation. Si tu supprimes le dernier brouillon, un texte vide s’ouvre. **Vider le message**, à côté de la zone de texte, efface le contenu du brouillon et peut être annulé. **Rétablir** revient sur la dernière annulation du texte actif.

Le premier lancement utilise la configuration intégrée dans `web/index.html`. Cette édition reprend les réglages actifs du profil de référence, dont le survol de 1 seconde pour le clavier et de 2 secondes pour les suggestions, les boutons de suggestion de 80 px de haut et 128 px de large au minimum, le clavier AZERTY direct, le mode sombre et le zoom à 80 %. Les préférences du profil sont reprises à chaque ouverture.

La fenêtre Windows démarre maximisée avec une marge de 6 px de chaque côté du contenu. Elle utilise l’icône `parole-libre.ico`, inspirée de la bulle de dialogue du clavier. **Plein écran**, à côté de **Zoom**, occupe tout l’écran avec la barre de titre et la barre des tâches masquées. **Quitter le plein écran** restaure la fenêtre comme elle était. Le bouton **À propos**, à côté de **Réglages**, affiche les coordonnées, la version de l’application et sa date de compilation.

Le bouton **Zoom** dans la barre du haut ouvre un curseur de **50 à 200 %** par pas de 2 points. La valeur s’affiche pendant le déplacement et s’applique quand tu relâches le curseur. Les boutons **−** et **+** ajustent le zoom d’un pas. Le niveau sélectionné est enregistré avec les réglages du profil.

Le bouton **Mode sombre**, à gauche de **Zoom**, bascule l’interface entre les thèmes clair et sombre. Le choix est conservé dans les réglages du profil.

En bas du clavier, **Effacer le mot** supprime le mot entier quand le curseur est à l’intérieur, ou le mot précédent. **Annuler** rétablit le texte effacé.

Dans **Disposition du clavier**, les curseurs des groupes et des sous-menus règlent chaque dimension de **Auto** à **12**. Les dispositions **AZERTY direct** et **QWERTY direct** affichent les 26 lettres sur trois rangées fixes. Pour leurs accents, chiffres et signes, le nombre de lignes et de colonnes se choisit dans **Touches des sous-menus**.

Le réglage **Couleur des voyelles** distingue les touches `A`, `E`, `I`, `O`, `U`, `Y`, ainsi que les voyelles accentuées et les ligatures `Æ` et `Œ`. Il propose le bleu, le turquoise, le violet, l’orange et le rose, avec le bleu par défaut. Le choix est enregistré dans le profil et s’applique aux claviers directs comme aux sous-menus.

La touche **Maj.** s’applique au caractère suivant à la première activation, se verrouille à la deuxième et se désactive à la troisième. Un survol prolongé ou un clic maintenu verrouille aussi la touche. Dans la disposition AZERTY par groupes, **Maj.** affiche les symboles et les chiffres de la rangée correspondante.

## Construire l’installateur

Sous Windows x64, récupère les sources de ce dépôt, puis double-clique sur `Recompiler-Parole-Libre.cmd`. Le script place le nouvel exécutable dans le dossier `recompilation`.

Le premier lancement télécharge les dépendances manquantes, dont le SDK .NET. Les fichiers téléchargés sont vérifiés puis conservés dans le dossier `cache` des sources.

Depuis PowerShell 5.1 ou 7, tu peux aussi lancer `./build-windows.ps1` dans le dossier des sources. Il écrit le fichier `build/Parole-Libre-1.19.11-Windows-x64.exe` par défaut. L’option `-UseCache` permet de reconstruire uniquement avec les fichiers déjà en cache. `-PackageFormat Zip` produit une archive. Ajoute `-UpdateInstalledAt` avec le dossier `Application` d’une installation existante pour la mettre à jour directement après avoir fermé Parole libre.

Le paquet contient le graphe ONNX de CamemBERTv2, qui décrit le calcul. Les poids d’ALMAnaCH sont téléchargés à la demande et sont conservés dans le profil. Le graphe peut être régénéré en exportant le modèle de classement avec `export-camembert.py`, puis en utilisant `externalize-camembert.py` avec le fichier `model.safetensors` d’origine. [CamemBERTv2 d’ALMAnaCH](https://huggingface.co/almanach/camembertv2-base)

L’installateur est produit sans certificat de signature. Si une dépendance doit être mise à jour, vérifie sa provenance et son empreinte avant de changer sa référence dans le script.

## Données de complétion

Lexique 3.83 a été créé par Boris New, Christophe Pallier et leurs contributeurs. Les fréquences des entrées qui ont la même orthographe sont additionnées. Le clavier utilise le lexique pour vérifier les mots extraits du vocabulaire de CamemBERTv2 et fournir des candidats supplémentaires, notamment des mots que le modèle découpe en plusieurs éléments. Les données adaptées sont distribuées sous licence CC BY-SA 4.0, fournie dans `lexique-licence.txt`. [Lexique 3.83](https://openlexicon.fr/datasets-info/Lexique383/README-Lexique.html)

Les modèles facultatifs proviennent de Qwen. Le moteur d’inférence local est llama.cpp. [Modèles Qwen](https://huggingface.co/Qwen) · [llama.cpp](https://github.com/ggml-org/llama.cpp)

Le dictionnaire classé est intégré à `web/index.html`. Pour le régénérer avec Node.js, lance `node update-lexicon.mjs chemin/vers/Lexique383.tsv`.
