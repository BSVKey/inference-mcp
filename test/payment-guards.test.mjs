// Offline checks for the per-call payment guards (x402_infer, xrp_infer): the
// offer a 402 names is checked for scheme, network, asset and a per-call maximum
// before any wallet lookup or signing. Fixtures are shaped like the live 402s.
// No network: these call the pure guard functions only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickBsvOffer, pickXrpOffer, isPaymentRequired, DEFAULT_MAX_SATS, DEFAULT_MAX_DROPS } from '../server.js';

const BSV_OFFER = {
  scheme: 'bsv-p2pkh', network: 'bsv', maxAmountRequired: '33387', asset: 'BSV',
  payTo: '1LdqUbdZ6GY71KxThU6aKfuKXxgmTn82cv', resource: 'https://inference.bsvkey.com/v1/x402/chat/completions',
  extra: { settlement: 'bsv-beef' },
};
const BSV_TESTNET_OFFER = { ...BSV_OFFER, network: 'bsv-testnet', payTo: 'n19nmeiXuHyMnSS5R34x9b7ePxHULPCk5p' };
const XRP_OFFER = {
  scheme: 'exact', network: 'xrpl:0', maxAmountRequired: '6130', asset: 'XRP',
  payTo: 'rK9UXxRpF1tksvbPSJDoDzu1S4QUDCyTAS', extra: { destinationTag: 2656912734, quote: 'q' },
};
const BASE_USDC = {
  scheme: 'exact', network: 'eip155:8453', maxAmountRequired: '10000', asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  payTo: '0x1111111111111111111111111111111111111111',
};
const body = (...accepts) => ({ x402Version: 1, error: 'payment required', accepts });

test('BSV: the live offer passes with the defaults', () => {
  const { offer, sats } = pickBsvOffer(body(BSV_OFFER));
  assert.equal(offer, BSV_OFFER);
  assert.equal(sats, 33387);
});

test('BSV: an offer that is not bsv-p2pkh is refused, not paid as a fallback (Y2)', () => {
  assert.throws(() => pickBsvOffer(body(BASE_USDC)), /^Error: payment_refused \(402\): no offer this client may pay/);
});

test('BSV: an unknown network is refused, not treated as mainnet (Y3)', () => {
  assert.throws(() => pickBsvOffer(body({ ...BSV_OFFER, network: 'bsv-foo' })), /payment_refused/);
});

test('BSV: the client pays only the networks it is set up for', () => {
  // Default is mainnet only: a testnet offer is refused...
  assert.throws(() => pickBsvOffer(body(BSV_TESTNET_OFFER)), /payment_refused/);
  // ...and a client set up for testnet refuses a mainnet offer, even listed first.
  assert.throws(() => pickBsvOffer(body(BSV_OFFER), { networks: ['bsv-testnet'] }), /payment_refused/);
  const { offer } = pickBsvOffer(body(BASE_USDC, BSV_OFFER, BSV_TESTNET_OFFER), { networks: ['bsv-testnet'] });
  assert.equal(offer, BSV_TESTNET_OFFER);
});

test('BSV: a named asset other than BSV is refused', () => {
  assert.throws(() => pickBsvOffer(body({ ...BSV_OFFER, asset: 'USD' })), /payment_refused/);
});

test('BSV: a quote above the per-call maximum is refused (Y4)', () => {
  assert.throws(() => pickBsvOffer(body({ ...BSV_OFFER, maxAmountRequired: '1000000000000000' })), /above the per-call maximum of 100000000 sats/);
  assert.throws(() => pickBsvOffer(body(BSV_OFFER), { maxSats: 33386 }), /above the per-call maximum/);
  assert.equal(pickBsvOffer(body(BSV_OFFER), { maxSats: 33387 }).sats, 33387);
  assert.equal(DEFAULT_MAX_SATS, 100_000_000);
});

test('BSV: amounts that are not whole positive satoshis are refused', () => {
  for (const v of ['0', '-5', '1.5', '1e9', 'abc', '', '99999999999999999999']) {
    assert.throws(() => pickBsvOffer(body({ ...BSV_OFFER, maxAmountRequired: v })), /payment_refused/, `amount ${v}`);
  }
});

test('BSV: a payTo that is not an address on the offer network is refused', () => {
  assert.throws(() => pickBsvOffer(body({ ...BSV_OFFER, payTo: BSV_TESTNET_OFFER.payTo })), /not a bsv address/);
  assert.throws(() => pickBsvOffer(body({ ...BSV_OFFER, payTo: BASE_USDC.payTo })), /payment_refused/);
});

test('XRP: the live offer passes with the defaults and uses the mainnet node', () => {
  const { offer, drops, node } = pickXrpOffer(body(XRP_OFFER));
  assert.equal(offer, XRP_OFFER);
  assert.equal(drops, 6130);
  assert.equal(node, 'wss://xrplcluster.com');
});

test('XRP: a Base USDC offer is refused before any ledger is contacted (X3)', () => {
  assert.throws(() => pickXrpOffer(body(BASE_USDC)), /^Error: payment_refused \(402\): no offer this client may pay/);
});

test('XRP: the offer is chosen by network, not by position, and the node follows the allowed network (X4)', () => {
  const testnet = { ...XRP_OFFER, network: 'xrpl:1' };
  assert.throws(() => pickXrpOffer(body(BASE_USDC, testnet)), /payment_refused/); // default xrpl:0 only
  const { offer, node } = pickXrpOffer(body(BASE_USDC, testnet), { networks: ['xrpl:1'] });
  assert.equal(offer, testnet);
  assert.equal(node, 'wss://s.altnet.rippletest.net:51233');
});

test('XRP: scheme upto and asset USD are refused (X5, X6)', () => {
  assert.throws(() => pickXrpOffer(body({ ...XRP_OFFER, scheme: 'upto' })), /payment_refused/);
  assert.throws(() => pickXrpOffer(body({ ...XRP_OFFER, asset: 'USD' })), /payment_refused/);
});

test('XRP: a quote above the per-call maximum is refused (X7)', () => {
  assert.throws(() => pickXrpOffer(body({ ...XRP_OFFER, maxAmountRequired: '1000000000000000' })), /above the per-call maximum of 20000000 drops/);
  assert.throws(() => pickXrpOffer(body(XRP_OFFER), { maxDrops: 6129 }), /above the per-call maximum/);
  assert.equal(DEFAULT_MAX_DROPS, 20_000_000);
});

test('XRP: a bad payTo or a missing destination tag is refused', () => {
  assert.throws(() => pickXrpOffer(body({ ...XRP_OFFER, payTo: BASE_USDC.payTo })), /not an XRP Ledger address/);
  assert.throws(() => pickXrpOffer(body({ ...XRP_OFFER, extra: { quote: 'q' } })), /destination tag/);
  assert.throws(() => pickXrpOffer(body({ ...XRP_OFFER, extra: { destinationTag: 2 ** 32, quote: 'q' } })), /destination tag/);
});

test('an offer list with nothing in it is refused by both', () => {
  assert.throws(() => pickBsvOffer(body()), /offered nothing/);
  assert.throws(() => pickXrpOffer({}), /offered nothing/);
});

test('a 2xx carrying a payment-required body or header is recognised (Y5)', () => {
  assert.equal(isPaymentRequired({ x402Version: 1, error: 'X-PAYMENT header is required', accepts: [BSV_OFFER] }), true);
  assert.equal(isPaymentRequired({}, new Headers({ 'payment-required': 'eyJ4NDAyVmVyc2lvbiI6Mn0=' })), true);
  const completion = { model: 'grok-4.3', choices: [{ index: 0, message: { role: 'assistant', content: 'hi' } }], x_bsv: { paidSats: 33387 } };
  assert.equal(isPaymentRequired(completion, new Headers({ 'x-payment-response': 'e30=' })), false);
});
