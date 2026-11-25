require('dotenv').config();
const fs = require('fs');
const DiscordBot = require('./client/DiscordBot');
const mongoHandler = require('./client/handler/mongoHandler');
const startEventWatcher = require('./utils/eventWatcher');
const startContractWatcher = require('./utils/contractWatcher');
const startCouponWatcher = require('./utils/couponWatcher');
const registrationWatcher = require('./utils/registrationWatcher');
const startDriverVacationWatcher = require('./utils/driverVacationWatcher');
const insuranceEvaluator = require('./utils/insuranceEvaluator');
const cargoMarketEvaluator = require('./utils/cargoMarket');
const startConvoyNotificationWatcher = require('./utils/convoyNotification');
const startNismaraPlusWatcher = require('./utils/nismaraPlusWatcher');
const startNcBoostWatcher = require('./utils/ncBoostWatcher');
const startGarageWatcher = require('./utils/garageCron');
const startUserCron = require('./utils/userCron');
const startFuelWatcher = require('./utils/fuelWatcher');
const { initLottoCron } = require('./utils/lotto');
const { initGiveawayCron } = require('./utils/giveawayWatcher');
const startAiHistoryWatcher = require('./utils/aiHistoryWatcher');

fs.writeFileSync('./terminal.log', '', 'utf-8');
const client = new DiscordBot();
const mongodb = mongoHandler(client);

module.exports = client;

client.connect();
startEventWatcher(client);
startContractWatcher(client);
startCouponWatcher(client);
registrationWatcher(client);
startDriverVacationWatcher(client);
insuranceEvaluator(client);
cargoMarketEvaluator(client);
initLottoCron(client);
initGiveawayCron(client);
startConvoyNotificationWatcher(client);
startNismaraPlusWatcher(client);
startNcBoostWatcher(client);
startGarageWatcher(client);
startUserCron(client);
startFuelWatcher(client);
startAiHistoryWatcher(client);

process.on('unhandledRejection', console.error);
process.on('uncaughtException', console.error);
