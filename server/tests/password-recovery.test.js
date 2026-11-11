import crypto from 'crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import bcrypt from 'bcrypt';
import { MongoMemoryServer } from 'mongodb-memory-server';
import app from '../app.js';
import User from '../models/User.js';
import { getAllowedOrigins, getClientAppUrl } from '../utils/clientUrl.js';

let mongoServer;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

afterEach(async () => {
  await User.deleteMany({});
});

const hashOtp = (id, otp) =>
  crypto.createHash('sha256').update(`${String(id)}:${otp}`).digest('hex');

const makeUser = () =>
  User.create({
    name: 'Reset Tester',
    username: 'resetter',
    email: 'reset@example.com',
    password: bcrypt.hashSync('OldPass123!', 4),
    isVerified: true,
  });

// The code is emailed (and email is disabled in tests), so after requesting a
// reset we plant a known code the same way the controller stores it.
const requestAndPlant = async (user, otp = '123456') => {
  const res = await request(app).post('/api/users/forgot-password').send({ email: user.email });
  expect(res.statusCode).toBe(200);
  await User.updateOne({ _id: user._id }, { $set: { resetPasswordOtpHash: hashOtp(user._id, otp) } });
};

describe('password recovery with a one-time code', () => {
  it('issues a token, code and expiry on request', async () => {
    const user = await makeUser();
    await request(app).post('/api/users/forgot-password').send({ username: 'RESETTER' });
    const after = await User.findById(user._id).lean();
    expect(after.resetPasswordToken).toHaveLength(64);
    expect(after.resetPasswordOtpHash).toHaveLength(64);
    expect(new Date(after.resetPasswordExpires).getTime()).toBeGreaterThan(Date.now());
  });

  it('answers the same for an unknown account', async () => {
    const res = await request(app).post('/api/users/forgot-password').send({ email: 'nobody@example.com' });
    expect(res.statusCode).toBe(200);
    expect(res.body.message).toMatch(/if the account exists/i);
  });

  it('does not re-issue within the resend cooldown', async () => {
    const user = await makeUser();
    await request(app).post('/api/users/forgot-password').send({ email: user.email });
    const first = (await User.findById(user._id).lean()).resetPasswordToken;
    await request(app).post('/api/users/forgot-password').send({ email: user.email });
    const second = (await User.findById(user._id).lean()).resetPasswordToken;
    expect(second).toBe(first);
  });

  it('exchanges a correct code for the reset token, then resets the password', async () => {
    const user = await makeUser();
    await requestAndPlant(user);

    const v = await request(app)
      .post('/api/users/forgot-password/verify-otp')
      .send({ identifier: 'reset@example.com', otp: '123456' });
    expect(v.statusCode).toBe(200);
    expect(v.body.token).toHaveLength(64);

    // The code is single-use.
    const again = await request(app)
      .post('/api/users/forgot-password/verify-otp')
      .send({ identifier: 'reset@example.com', otp: '123456' });
    expect(again.statusCode).toBe(400);

    const r = await request(app)
      .post(`/api/users/reset-password/${v.body.token}`)
      .send({ password: 'NewPass456!' });
    expect(r.statusCode).toBe(200);

    const after = await User.findById(user._id).lean();
    expect(await bcrypt.compare('NewPass456!', after.password)).toBe(true);
    expect(after.resetPasswordToken).toBeUndefined();
    expect(after.resetPasswordOtpHash).toBeUndefined();
  });

  it('burns the code after five wrong guesses', async () => {
    const user = await makeUser();
    await requestAndPlant(user);
    for (let i = 0; i < 5; i++) {
      const bad = await request(app)
        .post('/api/users/forgot-password/verify-otp')
        .send({ identifier: 'resetter', otp: '000000' });
      expect(bad.statusCode).toBe(400);
    }
    const right = await request(app)
      .post('/api/users/forgot-password/verify-otp')
      .send({ identifier: 'resetter', otp: '123456' });
    expect(right.statusCode).toBe(400);
  });

  it('rejects an expired code', async () => {
    const user = await makeUser();
    await requestAndPlant(user);
    await User.updateOne({ _id: user._id }, { $set: { resetPasswordExpires: new Date(Date.now() - 1000) } });
    const res = await request(app)
      .post('/api/users/forgot-password/verify-otp')
      .send({ identifier: 'resetter', otp: '123456' });
    expect(res.statusCode).toBe(400);
  });
});

describe('client URL helpers', () => {
  const saved = {};
  const keys = ['CLIENT_ORIGIN', 'FRONTEND_URL', 'VITE_FRONTEND_URL', 'CLIENT_BASE_PATH'];
  beforeEach(() => keys.forEach((k) => { saved[k] = process.env[k]; delete process.env[k]; }));
  afterEach(() => keys.forEach((k) => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }));

  it('never builds an email link from a comma-separated origin list', () => {
    process.env.CLIENT_ORIGIN = 'http://a:5175, http://b:5175/';
    process.env.CLIENT_BASE_PATH = 'hrpms';
    expect(getClientAppUrl()).toBe('http://a:5175/hrpms');
  });

  it('prefers FRONTEND_URL and does not double the base path', () => {
    process.env.CLIENT_ORIGIN = 'http://a:5175';
    process.env.FRONTEND_URL = 'https://site.example/hrpms/';
    process.env.CLIENT_BASE_PATH = '/hrpms';
    expect(getClientAppUrl()).toBe('https://site.example/hrpms');
  });

  it('de-duplicates origins and always allows FRONTEND_URL', () => {
    process.env.CLIENT_ORIGIN = 'http://a:5175,http://a:5175/,http://b:5176';
    process.env.FRONTEND_URL = 'https://site.example/hrpms';
    expect(getAllowedOrigins()).toEqual(['http://a:5175', 'http://b:5176', 'https://site.example']);
  });
});
