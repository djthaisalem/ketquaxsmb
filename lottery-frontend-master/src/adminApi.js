const apiRoot = (process.env.REACT_APP_API_URL || '/api').replace(/\/$/, '');

export const adminApi = (path = '') => `${apiRoot}/admin${path}`;
