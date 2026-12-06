import type { NextFunction, Request, Response } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { isSessionToken, verifySessionToken } from '../lib/authCrypto.ts';
import {
  DomainError,
  ensureAppSeeded,
  getOrCreateGoogleUser,
  getUserByUid,
  type DbUserWithStation,
} from '../db/repository.ts';

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  dbUser?: DbUserWithStation;
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Neautorizovaný přístup: chybí ověřovací token.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Neautorizovaný přístup: neplatný token.' });
    return;
  }

  try {
    await ensureAppSeeded();

    // 1. Server-issued email+password session token
    if (isSessionToken(token)) {
      const payload = verifySessionToken(token);
      if (!payload) {
        res.status(401).json({ error: 'Neplatné nebo vypršelé přihlášení. Přihlaste se prosím znovu.' });
        return;
      }
      const dbUser = await getUserByUid(payload.uid);
      if (!dbUser) {
        res.status(401).json({ error: 'Uživatelský účet nebyl nalezen. Přihlaste se prosím znovu.' });
        return;
      }
      if (payload.tv !== dbUser.tokenVersion) {
        res.status(401).json({
          error: 'Vaše přihlášení bylo ukončeno po změně oprávnění nebo hesla. Přihlaste se prosím znovu.',
        });
        return;
      }
      req.dbUser = dbUser;
      next();
      return;
    }

    // 2. Google OAuth (Firebase ID token)
    const decodedToken = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decodedToken;

    if (!decodedToken.email || !decodedToken.email_verified) {
      res.status(400).json({ error: 'Účet Google musí mít ověřenou e-mailovou adresu.' });
      return;
    }

    const rawInviteHeader = req.headers['x-invite-token'];
    const inviteToken =
      typeof rawInviteHeader === 'string' && rawInviteHeader.trim()
        ? rawInviteHeader.trim()
        : undefined;

    const dbUser = await getOrCreateGoogleUser({
      uid: decodedToken.uid,
      email: decodedToken.email,
      displayName: decodedToken.name,
      emailVerified: true,
      inviteToken,
    });
    req.dbUser = dbUser;
    next();
  } catch (error) {
    if (error instanceof DomainError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Auth middleware error:', error);
    const message =
      error instanceof Error && error.message.includes('Database')
        ? 'Databáze je dočasně nedostupná. Zkuste to prosím za chvíli.'
        : 'Neplatné nebo vypršelé přihlášení. Přihlaste se prosím znovu.';
    const status = message.includes('Databáze') ? 503 : 401;
    res.status(status).json({ error: message });
  }
};

export const requireStation = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (!req.dbUser?.stationId) {
    res.status(403).json({
      error: 'Váš účet není připojen k žádné hasičské jednotce.',
    });
    return;
  }
  next();
};

export const requireAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (!req.dbUser || req.dbUser.role !== 'admin') {
    res.status(403).json({
      error: 'Tato operace vyžaduje oprávnění globálního administrátora (Admin).',
    });
    return;
  }
  next();
};

export const requireManager = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (
    !req.dbUser ||
    !req.dbUser.stationId ||
    (req.dbUser.role !== 'admin' && req.dbUser.role !== 'manager')
  ) {
    res.status(403).json({
      error: 'Tato operace vyžaduje oprávnění správce jednotky (Správce nebo Admin).',
    });
    return;
  }
  next();
};

export const requireSpecialist = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (
    !req.dbUser ||
    !req.dbUser.stationId ||
    (req.dbUser.role !== 'admin' &&
      req.dbUser.role !== 'manager' &&
      req.dbUser.role !== 'specialist')
  ) {
    res.status(403).json({
      error: 'Tato operace vyžaduje oprávnění technika nebo správce jednotky.',
    });
    return;
  }
  next();
};

export const requireEquipmentCodeChange = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (
    !req.dbUser ||
    !req.dbUser.stationId ||
    (req.dbUser.role !== 'admin' && req.dbUser.role !== 'specialist')
  ) {
    res.status(403).json({
      error: 'Změnu kódu (QR štítku) existujícího vybavení může provést pouze Technik nebo Admin.',
    });
    return;
  }
  next();
};
