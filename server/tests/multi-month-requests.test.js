import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import app from '../app.js';
import jwt from 'jsonwebtoken';
import DTRRequest from '../models/DTRRequest.js';
import PayslipRequest from '../models/PayslipRequest.js';
import User from '../models/User.js';

let mongoServer;
let token;

// The create endpoints are HR-only; the public portal files through
// /api/portal/verify (see portal-verification.test.js).
const post = (url) => request(app).post(url).set('Authorization', `Bearer ${token}`);

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  const hr = await User.create({
    name: 'HR', username: 'hr', email: 'hr@example.com', password: 'x', userType: 'co-admin',
    canProcessDTR: true, canProcessPayroll: true, canViewDTR: true, canViewPayroll: true,
  });
  token = jwt.sign({ id: hr._id }, process.env.JWT_SECRET);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

afterEach(async () => {
  await DTRRequest.deleteMany({});
  await PayslipRequest.deleteMany({});
});

const base = { employeeId: '03-0946', email: 'someone@gmail.com' };

describe('POST /api/dtr-requests with several months', () => {
  it('files one request per month, sharing a batch id', async () => {
    const res = await post('/api/dtr-requests')
      .send({ ...base, periods: ['2026-06', '2026-04', '2026-05', '2026-05'] });
    expect(res.statusCode).toBe(201);
    expect(res.body.createdCount).toBe(3);
    expect(res.body.createdPeriods).toEqual(['2026-04', '2026-05', '2026-06']);

    const rows = await DTRRequest.find({}).sort({ startDate: 1 }).lean();
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.batchId)).size).toBe(1);
    // Whole calendar months, including February's length.
    expect(rows[0].startDate.toISOString().slice(0, 10)).toBe('2026-04-01');
    expect(rows[0].endDate.toISOString().slice(0, 10)).toBe('2026-04-30');
  });

  it('handles February in a leap year', async () => {
    await post('/api/dtr-requests').send({ ...base, periods: ['2028-02'] });
    const row = await DTRRequest.findOne({}).lean();
    expect(row.endDate.toISOString().slice(0, 10)).toBe('2028-02-29');
  });

  it('reuses a month that is still pending', async () => {
    await post('/api/dtr-requests').send({ ...base, periods: ['2026-05'] });
    const res = await post('/api/dtr-requests').send({ ...base, periods: ['2026-05', '2026-06'] });
    expect(res.body.createdPeriods).toEqual(['2026-06']);
    expect(res.body.pendingPeriods).toEqual(['2026-05']);
    expect(await DTRRequest.countDocuments({})).toBe(2);
  });

  it('rejects more than 12 months', async () => {
    const periods = Array.from({ length: 13 }, (_, i) => `2025-${String((i % 12) + 1).padStart(2, '0')}`);
    periods[12] = '2026-01';
    const res = await post('/api/dtr-requests').send({ ...base, periods });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('TOO_MANY_MONTHS');
  });

  it('still accepts the legacy single start/end range', async () => {
    const res = await post('/api/dtr-requests')
      .send({ ...base, startDate: '2026-05-01', endDate: '2026-05-31' });
    expect(res.statusCode).toBe(201);
    expect(res.body.data.employeeId).toBe('03-0946');
  });
});

describe('POST /api/payslip-requests', () => {
  it('lets an already-sent month be requested again', async () => {
    await PayslipRequest.create({ ...base, period: '2026-05', status: 'sent' });
    const res = await post('/api/payslip-requests').send({ ...base, periods: ['2026-05'] });
    expect(res.statusCode).toBe(201);
    expect(res.body.createdPeriods).toEqual(['2026-05']);
  });

  it('does not duplicate a pending month', async () => {
    await post('/api/payslip-requests').send({ ...base, periods: ['2026-05'] });
    const res = await post('/api/payslip-requests').send({ ...base, periods: ['2026-05', '2026-06'] });
    expect(res.body.createdPeriods).toEqual(['2026-06']);
    expect(res.body.pendingPeriods).toEqual(['2026-05']);
  });
});
