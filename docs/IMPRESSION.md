# Impression : bons, factures, récapitulatifs

Formats : **A4** (facture, récapitulatif), **A5** demi-A4 (bon, demi-facture, portrait ou paysage) et **ticket 80 mm** (imprimante thermique).
Tout se règle dans le menu **🖨️ Impression** (gérant) : identité imprimée (nom, téléphones, adresse, e-mail, NIU, RCCM, logo, en-tête, pied, conditions), modèle, formats, textes, éléments affichés. L'aperçu se met à jour pendant la saisie.

## Modèles

| Modèle  | Pour | Rendu |
|---------|------|-------|
| Sobre   | Epson LQ-590 (matricielle), imprimantes ticket | Noir et blanc, filets et encadrés, aucun aplat |
| Couleur | Laser, jet d'encre, PDF envoyé au client | Bandeau et accents à la couleur choisie |

Le ticket 80 mm est toujours en Sobre (papier thermique monochrome). Les effets « verre » de l'application (flou, transparence, dégradés) ne s'impriment sur aucune de ces imprimantes : l'identité passe par le logo, la police Jakarta, les titres et les encadrés.

## Réglages de la fenêtre d'impression (Chrome / Edge)

- **A4 / A5** : choisir le format indiqué sous l'aperçu, échelle 100 %, marges « Par défaut », décocher « En-têtes et pieds de page ».
- **Ticket 80 mm** : imprimante ticket, papier « 80 mm » (ou « Roll paper 80 × … »), marges « Aucune », échelle 100 %. La hauteur de page suit le contenu.

## Epson LQ-590

- Largeur de feuille 100 à 257 mm : l'A4 ne passe qu'en portrait (paysage = 297 mm). L'app refuse l'A4 paysage.
- A5 : régler le guide papier sur 148 mm (portrait) ou 210 mm (paysage).
- Sous Windows, si le format A5 n'apparaît pas : Panneau de configuration › Périphériques et imprimantes › sélectionner la LQ-590 › « Propriétés du serveur d'impression » › créer un formulaire 148 × 210 mm.

## Où imprimer

- **Bon de dépôt** : à la validation d'une commande (option « Imprimer le bon dès la validation »), ou depuis le détail d'une commande.
- **Facture** : détail d'une commande livrée, ou menu **🧾 Factures** (historique, réimpression avec mention DUPLICATA).
- **Récapitulatif client** : fiche client › « Récapitulatif » (mois en cours ou tout l'historique).
