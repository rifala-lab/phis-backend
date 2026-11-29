const axios = require('axios');
const { DDOS_SERVER_URL, DDOS_SERVER_TOKEN } = require('../config/constants');

function getHeaders() {
  return {
    Authorization: `Bearer ${DDOS_SERVER_TOKEN}`,
    'Content-Type': 'application/json',
  };
}

/**
 * Proxy GET request ke ddosapi
 */
async function forwardGet(endpoint, params) {
  try {
    const res = await axios.get(`${DDOS_SERVER_URL}${endpoint}`, {
      headers: getHeaders(),
      params,
      timeout: 15000,
    });
    return { status: res.status, data: res.data };
  } catch (err) {
    if (err.response) {
      return { status: err.response.status, data: err.response.data };
    }
    throw err;
  }
}

/**
 * Proxy POST request ke ddosapi
 */
async function forwardPost(endpoint, body) {
  try {
    const res = await axios.post(`${DDOS_SERVER_URL}${endpoint}`, body, {
      headers: getHeaders(),
      timeout: 15000,
    });
    return { status: res.status, data: res.data };
  } catch (err) {
    if (err.response) {
      return { status: err.response.status, data: err.response.data };
    }
    throw err;
  }
}

module.exports = { forwardGet, forwardPost };
