import { notifyTelegram } from '../telegram.mjs';
import { createGoogleHandlers } from '../google-auth.mjs';
import { memberRecord } from '../controllers/membership.controller.mjs';
import { homepageVipShowcase } from '../controllers/homepage-vip-showcase.mjs';
import pool from '../db.mjs';
import { createApipayHandlers } from '../apipay.mjs';
import {homepageHighlights} from '../controllers/homepage-highlights.mjs';
import { memberStatistics } from '../controllers/membership-statistics.mjs';
import { Router } from 'express';
const lotteryRoutes = new Router();

/*
 * controller
 */
import lotteryController from '../controllers/lottery.controller.mjs';
import { advanced, byDate, frequency, gaps, homepageForecasts, homepageStatistics, latest, numberQuery, overview, strategies, tripleReport, vipStrategies } from '../controllers/dashboard.controller.mjs';
import { requireAdmin } from '../controllers/admin.controller.mjs';
import { crawlToday } from '../controllers/crawl.controller.mjs';
import { activePlans, startTrial, authenticate, getMemberAccount, loginMember, paymentMethods, registerMember, requestPlan, requireVip, submitPaymentRequest, updateMemberEmail, updateMemberPassword, vipHistory, vipTrialResults } from '../controllers/membership.controller.mjs';

/*
 * define route
 */
lotteryRoutes.get('/get/by_date', lotteryController.getByDate);
lotteryRoutes.get('/dashboard', overview);
lotteryRoutes.get('/draws/latest', latest);
lotteryRoutes.get('/draws/:date', byDate);
lotteryRoutes.get('/statistics/frequency', authenticate, requireVip, frequency);
lotteryRoutes.get('/data-gaps', gaps);
lotteryRoutes.get('/statistics/advanced', authenticate, requireVip, advanced);
lotteryRoutes.get('/statistics/numbers', authenticate, requireVip, numberQuery);
lotteryRoutes.get('/statistics/triple-report', authenticate, requireVip, tripleReport);
lotteryRoutes.get('/statistics/strategies', requireAdmin, strategies);
lotteryRoutes.get('/statistics/vip-strategies', authenticate, requireVip, vipStrategies);
lotteryRoutes.get('/homepage-forecasts', authenticate, requireVip, homepageForecasts);
lotteryRoutes.get('/homepage-statistics', homepageStatistics);
lotteryRoutes.get('/homepage-highlights', homepageHighlights);
lotteryRoutes.get('/homepage-vip-showcase', homepageVipShowcase);
lotteryRoutes.get('/membership-plans', activePlans);
lotteryRoutes.get('/payment-methods', paymentMethods);
const google = createGoogleHandlers({pool,memberRecord,notify:notifyTelegram});
lotteryRoutes.get('/member/google/config', google.config);
lotteryRoutes.post('/member/google/start', google.start);
lotteryRoutes.post('/member/google/link', authenticate, google.start);
lotteryRoutes.get('/member/google/callback', google.callback);
lotteryRoutes.post('/member/google/complete', google.complete);
lotteryRoutes.post('/member/register', registerMember);
lotteryRoutes.post('/member/login', loginMember);
lotteryRoutes.get('/member/account', authenticate, getMemberAccount);
lotteryRoutes.get('/member/plans', authenticate, activePlans);
lotteryRoutes.post('/member/trial', authenticate, startTrial);
lotteryRoutes.put('/member/email', authenticate, updateMemberEmail);
lotteryRoutes.put('/member/password', authenticate, updateMemberPassword);
lotteryRoutes.post('/member/plan-request', authenticate, requestPlan);
const apipay = createApipayHandlers({ pool });
lotteryRoutes.post('/member/apipay/checkout', authenticate, apipay.checkout);
lotteryRoutes.get('/member/apipay/orders/:id', authenticate, apipay.status);
lotteryRoutes.post('/member/payment-requests/:id/submit', authenticate, submitPaymentRequest);
lotteryRoutes.get('/member/vip-trial-results', authenticate, requireVip, vipTrialResults);
lotteryRoutes.get('/member/homepage-vip-showcase', authenticate, requireVip, homepageVipShowcase);
lotteryRoutes.get('/member/statistics', authenticate, requireVip, memberStatistics);
lotteryRoutes.get('/member/vip-history', authenticate, requireVip, vipHistory);
lotteryRoutes.post('/crawl', requireAdmin, crawlToday);

export default lotteryRoutes;
