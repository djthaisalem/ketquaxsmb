import { unlockMemberDevices } from '../controllers/admin.controller.mjs';
import { Router } from 'express';
import { apiStatus, crawlNow, createPlan, createUser, deleteUser, getBalancedDistinctResearchJob, getEnsembleWalkForward, getHot14Backtest, getPrequentialVipResearch, getResearchBacktest, getSalemWalkForward, getVip2ResearchStrategy, listNotifications, listPlans, listResults, listUsers, listVipResults, login, overview, paymentSettings, refreshReferenceResearchBacktest, refreshResearchBacktest, requireAdmin, runBalancedDistinctResearch, updateApiSetting, updatePaymentRequest, updatePaymentSettings, updatePlan, updateTelegram, updateUser } from '../controllers/admin.controller.mjs';

const adminRoutes = Router();

adminRoutes.post('/login', login);
adminRoutes.use(requireAdmin);
adminRoutes.post('/users/:id/unlock-devices',unlockMemberDevices);
adminRoutes.get('/overview', overview);
adminRoutes.get('/api-status', apiStatus);
adminRoutes.post('/crawl', crawlNow);
adminRoutes.put('/settings/:key', updateApiSetting);
adminRoutes.get('/payments', paymentSettings);
adminRoutes.put('/payments', updatePaymentSettings);
adminRoutes.get('/notifications', listNotifications);
adminRoutes.put('/notifications/telegram', updateTelegram);
adminRoutes.patch('/payment-requests/:id', updatePaymentRequest);
adminRoutes.get('/users', listUsers);
adminRoutes.post('/users', createUser);
adminRoutes.patch('/users/:id', updateUser);
adminRoutes.delete('/users/:id', deleteUser);
adminRoutes.get('/plans', listPlans);
adminRoutes.post('/plans', createPlan);
adminRoutes.patch('/plans/:id', updatePlan);
adminRoutes.get('/results', listResults);
adminRoutes.get('/vip-results', listVipResults);
adminRoutes.get('/research-backtest', getResearchBacktest);
adminRoutes.post('/research-backtest/refresh', refreshResearchBacktest);
adminRoutes.post('/research-backtest/reference/refresh', refreshReferenceResearchBacktest);
adminRoutes.post('/research-backtest/balanced-distinct/run', runBalancedDistinctResearch);
adminRoutes.get('/research-backtest/balanced-distinct/jobs/:id', getBalancedDistinctResearchJob);
adminRoutes.get('/research-backtest/vip2-strategy', getVip2ResearchStrategy);
adminRoutes.get('/research-backtest/prequential', getPrequentialVipResearch);
adminRoutes.get('/research-backtest/hot14', getHot14Backtest);
adminRoutes.get('/research-backtest/salem', getSalemWalkForward);
adminRoutes.get('/research-backtest/ensemble', getEnsembleWalkForward);

export default adminRoutes;
