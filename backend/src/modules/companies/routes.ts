import { Router, type Request } from 'express';
import { companyPersonSchema, companySchema } from '@meetingpnt/shared';
import type { CompanyPersonKind } from '@prisma/client';
import { authenticate } from '../../middleware/authenticate.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as companies from './service.js';

/** Add, resend, remove — the same three for office staff and for the leader list. */
function peopleRoutes(
  router: Router,
  path: string,
  kind: CompanyPersonKind,
  companyOf: (req: Request) => Promise<string>,
) {
  router.post(path, validate(companyPersonSchema), async (req, res, next) => {
    try {
      const result = await companies.addPerson(await companyOf(req), kind, req.body, req.user!.id);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post(`${path}/:personId/resend`, async (req, res, next) => {
    try {
      const personId = req.params.personId as string;
      await companies.resendInvite(await companyOf(req), kind, personId, req.user!.id);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  router.delete(`${path}/:personId`, async (req, res, next) => {
    try {
      const personId = req.params.personId as string;
      await companies.removePerson(await companyOf(req), kind, personId, req.user!.id);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });
}

// Mounted at /api/admin/companies.
export const adminCompaniesRouter = Router();
adminCompaniesRouter.use(authenticate, requireRole('admin'));

adminCompaniesRouter.get('/', async (_req, res, next) => {
  try {
    res.json({ companies: await companies.listCompanies() });
  } catch (err) {
    next(err);
  }
});

adminCompaniesRouter.post('/', validate(companySchema), async (req, res, next) => {
  try {
    res.status(201).json({ company: await companies.createCompany(req.body.name) });
  } catch (err) {
    next(err);
  }
});

adminCompaniesRouter.patch('/:companyId', validate(companySchema), async (req, res, next) => {
  try {
    await companies.renameCompany(req.params.companyId as string, req.body.name);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

adminCompaniesRouter.delete('/:companyId', async (req, res, next) => {
  try {
    await companies.deleteCompany(req.params.companyId as string, req.user!.id);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

peopleRoutes(adminCompaniesRouter, '/:companyId/staff', 'staff', async (req) =>
  String(req.params.companyId),
);

// Mounted at /api/operator: office staff, and only ever their own company.
export const operatorRouter = Router();
operatorRouter.use(authenticate);

operatorRouter.get('/company', async (req, res, next) => {
  try {
    res.json(await companies.getOperatorCompany(req.user!.id));
  } catch (err) {
    next(err);
  }
});

peopleRoutes(operatorRouter, '/leaders', 'leader', async (req) => {
  const company = await companies.requireStaffCompany(req.user!.id);
  return company.id;
});

// Public: the link is opened by someone with no account yet.
export const companyInvitationsRouter = Router();

companyInvitationsRouter.get('/:token', async (req, res, next) => {
  try {
    res.json(await companies.previewInvite(req.params.token as string));
  } catch (err) {
    next(err);
  }
});
