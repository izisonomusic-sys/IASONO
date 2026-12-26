# Préparation du paiement Moneroo — IA Sono

Cette branche ajoute une intégration **désactivée par défaut**. Le service de production reste sur son fournisseur de paiement actuel tant que le basculement n'est pas explicitement activé.

## Activation ultérieure

Dans les secrets Render du service `IASONO`, ajouter :
- `PAYMENT_PROVIDER=moneroo`
- `MONEROO_API_KEY` : clé secrète API Moneroo
- `MONEROO_WEBHOOK_SECRET` : secret de signature du webhook Moneroo

Ne jamais placer ces valeurs dans Git, dans le navigateur ou dans une conversation.

## Webhook Moneroo

Dans le tableau de bord Moneroo, configurer l'URL :

`https://iasono.onrender.com/api/billing/moneroo-webhook`

Activer les événements `payment.success`, `payment.initiated`, `payment.failed`, `payment.cancelled`.

Le webhook vérifie la signature HMAC-SHA256, puis le backend relit la transaction auprès de Moneroo avant d'accorder les Notes. Les transactions restent dans la table existante `payment_transactions`, avec `gateway=moneroo`, et la fonction RPC déjà présente crédite le solde une seule fois.

## Périmètre initial

Le premier périmètre est limité au Togo en XOF, avec T-Money (`togocel`) et Moov Money (`moov_tg`). L'intégration utilise le checkout hébergé Moneroo : le client est redirigé vers le paiement puis revient sur IA Sono.

L'activation ne doit se faire qu'après configuration des deux secrets, activation des méthodes Togo dans le compte Moneroo et un paiement de test validé.

## Fournisseur musical Suno

Aucun connecteur Suno n'est activé dans cette branche. L'API développeur Suno est en bêta avec accès partenaire sélectionné ; le MCP Suno est un connecteur du compte individuel, pas un endpoint backend pour les clients IA Sono. N'intégrer Suno qu'après autorisation API écrite, documentation partenaire et confirmation des droits commerciaux et de redistribution.
