import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type {
  CounterpartOrgNodeKind,
  CounterpartOrgRecipientRole,
  CounterpartOrgRevision,
  CounterpartOrgRevisionStatus,
  CounterpartOrgTransition,
  CounterpartOrgTransitionType,
  CounterpartOrgUnit,
} from '../../domain/counterpart-org.js';
import { assertValidRoleDisclosure } from '../../domain/privacy.js';
import type {
  Account,
  DirectoryBundle,
  DocumentLedgerLink,
  ExternalRecord,
  LedgerEntry,
  LedgerPersonLink,
  MemberDocument,
  MemberRecord,
  MembershipEvent,
  Organ,
  OrganMembership,
  OrganSeatType,
  Person,
  PersonAlias,
  PersonRole,
  PrivacyBundle,
  PrivacyRule,
  PrivacyRuleType,
  PublicDisclosure,
  RoleScope,
  StripToken,
  StripTokensConfig,
  SyncMetadata,
  Unit,
} from '../../domain/types.js';
import type {
  AccountsRepository,
  CounterpartOrgRepository,
  DocumentLinksRepository,
  LedgerRepository,
  OrgansRepository,
  PeopleRepository,
  PrivacyRepository,
  SyncMetadataRepository,
  UnionRepositories,
  UnitsRepository,
} from '../repositories.js';
import type { SqliteOrmDb } from './client.js';
import {
  accounts,
  counterpartOrgRevisions,
  counterpartOrgTransitions,
  counterpartOrgUnits,
  documentLedgerLinks,
  externalProfiles,
  ledgerEntries,
  ledgerPersonLinks,
  memberDocuments,
  memberProfiles,
  membershipEvents,
  organMemberships,
  organs,
  people,
  personAliases,
  personRoles,
  privacyRules,
  stripTokens,
  syncMetadata,
  units,
} from './schema.js';

type QueryExecutor = Pick<
  SqliteOrmDb,
  'select' | 'insert' | 'update' | 'delete'
>;

class SqliteUnitsRepository implements UnitsRepository {
  constructor(private readonly exec: QueryExecutor) {}

  async listAll(): Promise<Unit[]> {
    const rows = await this.exec.select().from(units).orderBy(asc(units.code));
    return rows.map((r) => ({
      code: r.code,
      name: r.name,
      officialName: r.officialName,
      shortName: r.shortName,
      fullName: r.fullName,
      status: r.status as Unit['status'],
      openedOn: r.openedOn,
      closedOn: r.closedOn,
      ledgerSheet: r.ledgerSheet,
      rawDir: r.rawDir,
      note: r.note,
    }));
  }

  async findByCode(code: string): Promise<Unit | null> {
    const rows = await this.exec.select().from(units).where(eq(units.code, code));
    const r = rows[0];
    if (!r) return null;
    return {
      code: r.code,
      name: r.name,
      officialName: r.officialName,
      shortName: r.shortName,
      fullName: r.fullName,
      status: r.status as Unit['status'],
      openedOn: r.openedOn,
      closedOn: r.closedOn,
      ledgerSheet: r.ledgerSheet,
      rawDir: r.rawDir,
      note: r.note,
    };
  }

  async upsertMany(items: Unit[]): Promise<void> {
    for (const u of items) {
      await this.exec
        .insert(units)
        .values({
          code: u.code,
          name: u.name,
          officialName: u.officialName,
          shortName: u.shortName,
          fullName: u.fullName,
          status: u.status,
          openedOn: u.openedOn,
          closedOn: u.closedOn,
          ledgerSheet: u.ledgerSheet,
          rawDir: u.rawDir,
          note: u.note,
        })
        .onConflictDoUpdate({
          target: units.code,
          set: {
            name: u.name,
            officialName: u.officialName,
            shortName: u.shortName,
            fullName: u.fullName,
            status: u.status,
            openedOn: u.openedOn,
            closedOn: u.closedOn,
            ledgerSheet: u.ledgerSheet,
            rawDir: u.rawDir,
            note: u.note,
          },
        });
    }
  }
}

class SqliteAccountsRepository implements AccountsRepository {
  constructor(private readonly exec: QueryExecutor) {}

  async listAll(): Promise<Account[]> {
    return this.exec.select().from(accounts);
  }

  async replaceAll(items: Account[]): Promise<void> {
    await this.exec.delete(accounts);
    if (items.length === 0) return;
    await this.exec.insert(accounts).values(
      items.map((a) => ({
        category: a.category,
        gwan: a.gwan,
        hang: a.hang,
        mok: a.mok,
        description: a.description,
      })),
    );
  }
}

class SqlitePrivacyRepository implements PrivacyRepository {
  constructor(private readonly exec: QueryExecutor) {}

  async listStripTokens(): Promise<StripToken[]> {
    const rows = await this.exec.select().from(stripTokens);
    return rows.map((r) => ({
      category: r.category as StripToken['category'],
      token: r.token,
    }));
  }

  async replaceStripTokens(tokens: StripToken[]): Promise<void> {
    await this.exec.delete(stripTokens);
    if (tokens.length === 0) return;
    await this.exec
      .insert(stripTokens)
      .values(tokens.map((t) => ({ category: t.category, token: t.token })))
      .onConflictDoNothing();
  }

  async listRules(): Promise<PrivacyRule[]> {
    const rows = await this.exec.select().from(privacyRules);
    return rows.map((r) => ({
      ruleType: r.ruleType as PrivacyRule['ruleType'],
      matchKey: r.matchKey,
      replacement: r.replacement,
      note: r.note,
    }));
  }

  async upsertRules(rules: PrivacyRule[]): Promise<void> {
    for (const rule of rules) {
      await this.exec
        .insert(privacyRules)
        .values({
          ruleType: rule.ruleType,
          matchKey: rule.matchKey,
          replacement: rule.replacement,
          note: rule.note,
        })
        .onConflictDoUpdate({
          target: [privacyRules.ruleType, privacyRules.matchKey],
          set: {
            replacement: rule.replacement,
            note: rule.note,
          },
        });
    }
  }

  async deleteRule(ruleType: PrivacyRuleType, matchKey: string): Promise<void> {
    await this.exec
      .delete(privacyRules)
      .where(
        and(
          eq(privacyRules.ruleType, ruleType),
          eq(privacyRules.matchKey, matchKey),
        ),
      );
  }
}

class SqliteOrgansRepository implements OrgansRepository {
  constructor(private readonly exec: QueryExecutor) {}

  private mapOrgan(r: typeof organs.$inferSelect): Organ {
    return {
      code: r.code,
      name: r.name,
      bylawsRef: r.bylawsRef,
      quorumRule: r.quorumRule,
      sortOrder: r.sortOrder,
      isActive: r.isActive,
    };
  }

  private mapMembership(r: typeof organMemberships.$inferSelect): OrganMembership {
    return {
      membershipId: r.membershipId,
      organCode: r.organCode,
      personId: r.personId,
      roleId: r.roleId,
      seatType: r.seatType as OrganSeatType,
      seatTitle: r.seatTitle,
      termLabel: r.termLabel,
      validFrom: r.validFrom,
      validTo: r.validTo,
      endedOn: r.endedOn,
      endReason: r.endReason,
      sortOrder: r.sortOrder,
      note: r.note,
    };
  }

  async listOrgans(): Promise<Organ[]> {
    const rows = await this.exec
      .select()
      .from(organs)
      .orderBy(asc(organs.sortOrder), asc(organs.code));
    return rows.map((r) => this.mapOrgan(r));
  }

  async findOrganByCode(code: string): Promise<Organ | null> {
    const rows = await this.exec.select().from(organs).where(eq(organs.code, code));
    return rows[0] ? this.mapOrgan(rows[0]) : null;
  }

  async upsertOrgans(items: Organ[]): Promise<void> {
    for (const o of items) {
      await this.exec
        .insert(organs)
        .values({
          code: o.code,
          name: o.name,
          bylawsRef: o.bylawsRef,
          quorumRule: o.quorumRule,
          sortOrder: o.sortOrder,
          isActive: o.isActive,
        })
        .onConflictDoUpdate({
          target: organs.code,
          set: {
            name: o.name,
            bylawsRef: o.bylawsRef,
            quorumRule: o.quorumRule,
            sortOrder: o.sortOrder,
            isActive: o.isActive,
          },
        });
    }
  }

  async listMemberships(filter?: {
    organCode?: string;
    personId?: string;
  }): Promise<OrganMembership[]> {
    const conds: SQL[] = [];
    if (filter?.organCode) {
      conds.push(eq(organMemberships.organCode, filter.organCode));
    }
    if (filter?.personId) {
      conds.push(eq(organMemberships.personId, filter.personId));
    }
    const base = this.exec.select().from(organMemberships);
    const filtered = conds.length > 0 ? base.where(and(...conds)) : base;
    const rows = await filtered.orderBy(
      asc(organMemberships.organCode),
      asc(organMemberships.sortOrder),
      asc(organMemberships.membershipId),
    );
    return rows.map((r) => this.mapMembership(r));
  }

  async findMembershipById(membershipId: string): Promise<OrganMembership | null> {
    const rows = await this.exec
      .select()
      .from(organMemberships)
      .where(eq(organMemberships.membershipId, membershipId));
    return rows[0] ? this.mapMembership(rows[0]) : null;
  }

  async upsertMembership(item: OrganMembership): Promise<void> {
    await this.exec
      .insert(organMemberships)
      .values({
        membershipId: item.membershipId,
        organCode: item.organCode,
        personId: item.personId,
        roleId: item.roleId,
        seatType: item.seatType,
        seatTitle: item.seatTitle,
        termLabel: item.termLabel,
        validFrom: item.validFrom,
        validTo: item.validTo,
        endedOn: item.endedOn,
        endReason: item.endReason,
        sortOrder: item.sortOrder,
        note: item.note,
      })
      .onConflictDoUpdate({
        target: organMemberships.membershipId,
        set: {
          organCode: item.organCode,
          personId: item.personId,
          roleId: item.roleId,
          seatType: item.seatType,
          seatTitle: item.seatTitle,
          termLabel: item.termLabel,
          validFrom: item.validFrom,
          validTo: item.validTo,
          endedOn: item.endedOn,
          endReason: item.endReason,
          sortOrder: item.sortOrder,
          note: item.note,
        },
      });
  }
}

class SqlitePeopleRepository implements PeopleRepository {
  constructor(
    private readonly exec: QueryExecutor,
    private readonly privacyRepo: PrivacyRepository,
    private readonly organsRepo: OrgansRepository,
  ) {}

  private mapPersonRow(r: typeof people.$inferSelect): Person {
    return {
      personId: r.personId,
      kind: r.kind as Person['kind'],
      name: r.name,
      phone: r.phone,
      email: r.email,
      status: r.status as Person['status'],
      note: r.note,
    };
  }

  private mapMemberRow(
    p: typeof people.$inferSelect,
    mp: typeof memberProfiles.$inferSelect,
  ): MemberRecord {
    return {
      personId: p.personId,
      kind: 'member',
      name: p.name,
      phone: p.phone,
      email: p.email,
      status: p.status as Person['status'],
      note: p.note,
      unitCode: mp.unitCode,
      birthDate: mp.birthDate,
      shift: mp.shift,
      employmentType: mp.employmentType,
      firstJoinedOn: mp.firstJoinedOn,
      joinedOn: mp.joinedOn,
      leftOn: mp.leftOn,
      memberWish: mp.memberWish,
      applicationDocKey: mp.applicationDocKey,
    };
  }

  async listPeople(): Promise<Person[]> {
    const rows = await this.exec.select().from(people).orderBy(asc(people.personId));
    return rows.map((r) => this.mapPersonRow(r));
  }

  async findPersonById(personId: string): Promise<Person | null> {
    const rows = await this.exec.select().from(people).where(eq(people.personId, personId));
    const r = rows[0];
    return r ? this.mapPersonRow(r) : null;
  }

  async listMembers(): Promise<MemberRecord[]> {
    const rows = await this.exec
      .select()
      .from(people)
      .innerJoin(memberProfiles, eq(people.personId, memberProfiles.personId))
      .orderBy(asc(people.personId));
    return rows.map(({ people: p, member_profiles: mp }) => this.mapMemberRow(p, mp));
  }

  async findMemberById(personId: string): Promise<MemberRecord | null> {
    const rows = await this.exec
      .select()
      .from(people)
      .innerJoin(memberProfiles, eq(people.personId, memberProfiles.personId))
      .where(eq(people.personId, personId));
    const row = rows[0];
    return row ? this.mapMemberRow(row.people, row.member_profiles) : null;
  }

  async listExternals(): Promise<ExternalRecord[]> {
    const rows = await this.exec
      .select()
      .from(people)
      .innerJoin(externalProfiles, eq(people.personId, externalProfiles.personId))
      .orderBy(asc(people.personId));
    return rows.map(({ people: p, external_profiles: ep }) => ({
      personId: p.personId,
      kind: 'external',
      name: p.name,
      phone: p.phone,
      email: p.email,
      status: p.status as Person['status'],
      note: p.note,
      org: ep.org,
      category: ep.category,
    }));
  }

  async upsertMember(record: MemberRecord): Promise<void> {
    await this.exec
      .insert(people)
      .values({
        personId: record.personId,
        kind: 'member',
        name: record.name,
        phone: record.phone,
        email: record.email,
        status: record.status,
        note: record.note,
      })
      .onConflictDoUpdate({
        target: people.personId,
        set: {
          kind: 'member',
          name: record.name,
          phone: record.phone,
          email: record.email,
          status: record.status,
          note: record.note,
        },
      });

    await this.exec
      .insert(memberProfiles)
      .values({
        personId: record.personId,
        unitCode: record.unitCode,
        birthDate: record.birthDate,
        shift: record.shift,
        employmentType: record.employmentType,
        firstJoinedOn: record.firstJoinedOn,
        joinedOn: record.joinedOn,
        leftOn: record.leftOn,
        memberWish: record.memberWish,
        applicationDocKey: record.applicationDocKey,
      })
      .onConflictDoUpdate({
        target: memberProfiles.personId,
        set: {
          unitCode: record.unitCode,
          birthDate: record.birthDate,
          shift: record.shift,
          employmentType: record.employmentType,
          firstJoinedOn: record.firstJoinedOn,
          joinedOn: record.joinedOn,
          leftOn: record.leftOn,
          memberWish: record.memberWish,
          applicationDocKey: record.applicationDocKey,
        },
      });
  }

  async upsertExternal(record: ExternalRecord): Promise<void> {
    await this.exec
      .insert(people)
      .values({
        personId: record.personId,
        kind: 'external',
        name: record.name,
        phone: record.phone,
        email: record.email,
        status: record.status,
        note: record.note,
      })
      .onConflictDoUpdate({
        target: people.personId,
        set: {
          kind: 'external',
          name: record.name,
          phone: record.phone,
          email: record.email,
          status: record.status,
          note: record.note,
        },
      });

    await this.exec
      .insert(externalProfiles)
      .values({
        personId: record.personId,
        org: record.org,
        category: record.category,
      })
      .onConflictDoUpdate({
        target: externalProfiles.personId,
        set: {
          org: record.org,
          category: record.category,
        },
      });
  }

  async listEvents(personId?: string): Promise<MembershipEvent[]> {
    const query = personId
      ? this.exec
          .select()
          .from(membershipEvents)
          .where(eq(membershipEvents.personId, personId))
          .orderBy(asc(membershipEvents.eventId))
      : this.exec.select().from(membershipEvents).orderBy(asc(membershipEvents.eventId));
    const rows = await query;
    return rows.map((r) => ({
      eventId: r.eventId,
      personId: r.personId,
      eventType: r.eventType as MembershipEvent['eventType'],
      eventDate: r.eventDate,
      fromUnit: r.fromUnit,
      toUnit: r.toUnit,
      reasonCategory: r.reasonCategory as MembershipEvent['reasonCategory'],
      rejoinCategory: r.rejoinCategory,
      reason: r.reason,
      docMdPath: r.docMdPath,
      refundTxId: r.refundTxId,
    }));
  }

  async addEvent(event: MembershipEvent): Promise<void> {
    await this.exec.insert(membershipEvents).values({
      eventId: event.eventId,
      personId: event.personId,
      eventType: event.eventType,
      eventDate: event.eventDate,
      fromUnit: event.fromUnit,
      toUnit: event.toUnit,
      reasonCategory: event.reasonCategory,
      rejoinCategory: event.rejoinCategory,
      reason: event.reason,
      docMdPath: event.docMdPath,
      refundTxId: event.refundTxId,
    });
  }

  async replaceEvents(items: MembershipEvent[]): Promise<void> {
    await this.exec.delete(membershipEvents);
    for (const ev of items) {
      await this.addEvent(ev);
    }
  }

  async listMemberDocuments(eventId?: string): Promise<MemberDocument[]> {
    const query = eventId
      ? this.exec
          .select()
          .from(memberDocuments)
          .where(eq(memberDocuments.eventId, eventId))
          .orderBy(asc(memberDocuments.docId))
      : this.exec.select().from(memberDocuments).orderBy(asc(memberDocuments.docId));
    const rows = await query;
    return rows.map((r) => ({
      docId: r.docId,
      eventId: r.eventId,
      personId: r.personId,
      docType: r.docType as MemberDocument['docType'],
      blobKey: r.blobKey,
      note: r.note,
      createdAt: r.createdAt,
    }));
  }

  async addMemberDocument(doc: MemberDocument): Promise<void> {
    await this.exec
      .insert(memberDocuments)
      .values({
        docId: doc.docId,
        eventId: doc.eventId,
        personId: doc.personId,
        docType: doc.docType,
        blobKey: doc.blobKey,
        note: doc.note,
        createdAt: doc.createdAt,
      })
      .onConflictDoUpdate({
        target: memberDocuments.docId,
        set: {
          eventId: doc.eventId,
          personId: doc.personId,
          docType: doc.docType,
          blobKey: doc.blobKey,
          note: doc.note,
          createdAt: doc.createdAt,
        },
      });
  }

  async listAliases(): Promise<PersonAlias[]> {
    const rows = await this.exec.select().from(personAliases).orderBy(asc(personAliases.alias));
    return rows.map((r) => ({
      alias: r.alias,
      personId: r.personId,
      matchMode: r.matchMode as PersonAlias['matchMode'],
      note: r.note,
    }));
  }

  async upsertAlias(alias: PersonAlias): Promise<void> {
    await this.exec
      .insert(personAliases)
      .values({
        alias: alias.alias,
        personId: alias.personId,
        matchMode: alias.matchMode,
        note: alias.note,
      })
      .onConflictDoUpdate({
        target: personAliases.alias,
        set: {
          personId: alias.personId,
          matchMode: alias.matchMode,
          note: alias.note,
        },
      });
  }

  private mapRoleRow(r: typeof personRoles.$inferSelect): PersonRole {
    return {
      roleId: r.roleId,
      personId: r.personId,
      org: r.org,
      title: r.title,
      publicDisclosure: r.publicDisclosure as PublicDisclosure,
      validFrom: r.validFrom,
      validTo: r.validTo,
      isPrimary: r.isPrimary,
      roleScope: r.roleScope as RoleScope,
      termLabel: r.termLabel,
      appointedOn: r.appointedOn,
      endedOn: r.endedOn,
      endReason: r.endReason,
      sortOrder: r.sortOrder,
      evidenceDocId: r.evidenceDocId,
      note: r.note,
    };
  }

  async listRoles(personId?: string): Promise<PersonRole[]> {
    const query = personId
      ? this.exec
          .select()
          .from(personRoles)
          .where(eq(personRoles.personId, personId))
          .orderBy(asc(personRoles.sortOrder), asc(personRoles.roleId))
      : this.exec
          .select()
          .from(personRoles)
          .orderBy(asc(personRoles.sortOrder), asc(personRoles.roleId));
    const rows = await query;
    return rows.map((r) => this.mapRoleRow(r));
  }

  async findRoleById(roleId: string): Promise<PersonRole | null> {
    const rows = await this.exec
      .select()
      .from(personRoles)
      .where(eq(personRoles.roleId, roleId));
    const row = rows[0];
    return row ? this.mapRoleRow(row) : null;
  }

  async upsertRole(role: PersonRole): Promise<void> {
    const scope: RoleScope = role.roleScope ?? 'other';
    assertValidRoleDisclosure(scope, role.publicDisclosure);
    const termLabel = role.termLabel ?? '';
    const appointedOn = role.appointedOn ?? null;
    const endedOn = role.endedOn ?? null;
    const endReason = role.endReason ?? '';
    const sortOrder = role.sortOrder ?? 100;
    const evidenceDocId = role.evidenceDocId ?? '';
    const note = role.note ?? '';
    await this.exec
      .insert(personRoles)
      .values({
        roleId: role.roleId,
        personId: role.personId,
        org: role.org,
        title: role.title,
        publicDisclosure: role.publicDisclosure,
        validFrom: role.validFrom,
        validTo: role.validTo,
        isPrimary: role.isPrimary,
        roleScope: scope,
        termLabel,
        appointedOn,
        endedOn,
        endReason,
        sortOrder,
        evidenceDocId,
        note,
      })
      .onConflictDoUpdate({
        target: personRoles.roleId,
        set: {
          personId: role.personId,
          org: role.org,
          title: role.title,
          publicDisclosure: role.publicDisclosure,
          validFrom: role.validFrom,
          validTo: role.validTo,
          isPrimary: role.isPrimary,
          roleScope: scope,
          termLabel,
          appointedOn,
          endedOn,
          endReason,
          sortOrder,
          evidenceDocId,
          note,
        },
      });
  }

  async setRoleDisclosure(roleId: string, disclosure: PublicDisclosure): Promise<void> {
    const existing = await this.findRoleById(roleId);
    if (!existing) {
      throw new Error(`직책을 찾을 수 없습니다: ${roleId}`);
    }
    assertValidRoleDisclosure(existing.roleScope, disclosure);
    await this.exec
      .update(personRoles)
      .set({ publicDisclosure: disclosure })
      .where(eq(personRoles.roleId, roleId));
  }

  async getDirectoryBundle(): Promise<DirectoryBundle> {
    const [allPeople, members, externals, events, docs, aliases, roles, organRows, membershipRows, tokenRows, ruleRows] =
      await Promise.all([
        this.listPeople(),
        this.listMembers(),
        this.listExternals(),
        this.listEvents(),
        this.listMemberDocuments(),
        this.listAliases(),
        this.listRoles(),
        this.organsRepo.listOrgans(),
        this.organsRepo.listMemberships(),
        this.privacyRepo.listStripTokens(),
        this.privacyRepo.listRules(),
      ]);

    const stripCfg: StripTokensConfig = {
      honorifics: tokenRows.filter((t) => t.category === 'honorific').map((t) => t.token),
      modifiers: tokenRows.filter((t) => t.category === 'modifier').map((t) => t.token),
      titles: tokenRows.filter((t) => t.category === 'title').map((t) => t.token),
    };

    const privacy: PrivacyBundle = {
      forbiddenNames: ruleRows
        .filter((r) => r.ruleType === 'forbidden_name')
        .map((r) => r.matchKey),
      targetMask: Object.fromEntries(
        ruleRows
          .filter((r) => r.ruleType === 'target_mask')
          .map((r) => [r.matchKey, r.replacement]),
      ),
      exactNoteReplacements: Object.fromEntries(
        ruleRows
          .filter((r) => r.ruleType === 'note_replacement')
          .map((r) => [r.matchKey, r.replacement]),
      ),
    };

    const idToName: Record<string, string> = {};
    for (const p of allPeople) {
      idToName[p.personId] = p.name;
    }

    return {
      people: allPeople,
      members,
      externals,
      membershipEvents: events,
      memberDocuments: docs,
      aliases,
      roles,
      organs: organRows,
      organMemberships: membershipRows,
      stripTokens: stripCfg,
      privacy,
      idToName,
    };
  }
}

class SqliteLedgerRepository implements LedgerRepository {
  constructor(private readonly exec: QueryExecutor) {}

  private mapLedgerRow(r: typeof ledgerEntries.$inferSelect): LedgerEntry {
    return {
      txId: r.txId,
      unitCode: r.unitCode,
      unitName: r.unitName,
      year: r.year,
      ym: r.ym,
      date: r.date,
      gubun: r.gubun,
      gwan: r.gwan,
      hang: r.hang,
      mok: r.mok,
      expType: r.expType,
      fund: r.fund,
      target: r.target,
      attrYm: r.attrYm,
      inc: r.inc,
      exp: r.exp,
      unitBal: r.unitBal,
      note: r.note,
      memo: r.memo,
    };
  }

  async listEntries(filter?: {
    unitCode?: string;
    ym?: string;
    year?: number;
  }): Promise<LedgerEntry[]> {
    const conditions: SQL[] = [];
    if (filter?.unitCode) {
      conditions.push(eq(ledgerEntries.unitCode, filter.unitCode));
    }
    if (filter?.ym) {
      conditions.push(eq(ledgerEntries.ym, filter.ym));
    }
    if (filter?.year !== undefined) {
      conditions.push(eq(ledgerEntries.year, filter.year));
    }

    const base = this.exec.select().from(ledgerEntries);
    const filtered = conditions.length > 0 ? base.where(and(...conditions)) : base;
    const rows = await filtered.orderBy(asc(sql`rowid`));
    return rows.map((r) => this.mapLedgerRow(r));
  }

  async findByTxId(txId: string): Promise<LedgerEntry | null> {
    const rows = await this.exec
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.txId, txId));
    const r = rows[0];
    return r ? this.mapLedgerRow(r) : null;
  }

  async listReferencedTxIds(): Promise<{
    documentLinks: string[];
    refundLinks: string[];
  }> {
    const docRows = await this.exec
      .select({ txId: documentLedgerLinks.txId })
      .from(documentLedgerLinks);
    const evRows = await this.exec
      .select({ refundTxId: membershipEvents.refundTxId })
      .from(membershipEvents);
    return {
      documentLinks: [...new Set(docRows.map((r) => r.txId))],
      refundLinks: [
        ...new Set(
          evRows
            .map((r) => r.refundTxId)
            .filter((v): v is string => typeof v === 'string' && v.length > 0),
        ),
      ],
    };
  }

  async replaceAllAndSyncLinks(
    entries: LedgerEntry[],
    links: LedgerPersonLink[],
  ): Promise<void> {
    const incomingIds = new Set(entries.map((e) => e.txId));
    const refs = await this.listReferencedTxIds();
    const missingDocRefs = refs.documentLinks.filter((id) => !incomingIds.has(id));
    if (missingDocRefs.length > 0) {
      throw new Error(
        `원장 동기화 중단: document_ledger_links가 참조하는 거래번호가 누락되었습니다: ${missingDocRefs.join(', ')}`,
      );
    }
    const missingRefundRefs = refs.refundLinks.filter((id) => !incomingIds.has(id));
    if (missingRefundRefs.length > 0) {
      throw new Error(
        `원장 동기화 중단: membership_events.refund_tx_id가 참조하는 거래번호가 누락되었습니다: ${missingRefundRefs.join(', ')}`,
      );
    }

    await this.exec.delete(ledgerPersonLinks);

    for (const e of entries) {
      await this.exec
        .insert(ledgerEntries)
        .values({
          txId: e.txId,
          unitCode: e.unitCode,
          unitName: e.unitName,
          year: e.year,
          ym: e.ym,
          date: e.date,
          gubun: e.gubun,
          gwan: e.gwan,
          hang: e.hang,
          mok: e.mok,
          expType: e.expType,
          fund: e.fund,
          target: e.target,
          attrYm: e.attrYm,
          inc: e.inc,
          exp: e.exp,
          unitBal: e.unitBal,
          note: e.note,
          memo: e.memo,
        })
        .onConflictDoUpdate({
          target: ledgerEntries.txId,
          set: {
            unitCode: e.unitCode,
            unitName: e.unitName,
            year: e.year,
            ym: e.ym,
            date: e.date,
            gubun: e.gubun,
            gwan: e.gwan,
            hang: e.hang,
            mok: e.mok,
            expType: e.expType,
            fund: e.fund,
            target: e.target,
            attrYm: e.attrYm,
            inc: e.inc,
            exp: e.exp,
            unitBal: e.unitBal,
            note: e.note,
            memo: e.memo,
          },
        });
    }

    // Delete obsolete ledger rows in chunks (safe because ref check passed above)
    const existingRows = await this.exec
      .select({ txId: ledgerEntries.txId })
      .from(ledgerEntries);
    const obsoleteIds = existingRows
      .map((row) => row.txId)
      .filter((txId) => !incomingIds.has(txId));
    for (let i = 0; i < obsoleteIds.length; i += 400) {
      const chunk = obsoleteIds.slice(i, i + 400);
      await this.exec.delete(ledgerEntries).where(inArray(ledgerEntries.txId, chunk));
    }

    for (const link of links) {
      await this.exec
        .insert(ledgerPersonLinks)
        .values({
          txId: link.txId,
          personId: link.personId,
          matchField: link.matchField,
        })
        .onConflictDoNothing();
    }
  }

  async listPersonLinks(txId?: string): Promise<LedgerPersonLink[]> {
    const query = txId
      ? this.exec
          .select()
          .from(ledgerPersonLinks)
          .where(eq(ledgerPersonLinks.txId, txId))
      : this.exec.select().from(ledgerPersonLinks);
    const rows = await query;
    return rows.map((r) => ({
      txId: r.txId,
      personId: r.personId,
      matchField: r.matchField as LedgerPersonLink['matchField'],
    }));
  }
}

class SqliteDocumentLinksRepository implements DocumentLinksRepository {
  constructor(private readonly exec: QueryExecutor) {}

  async listAll(): Promise<DocumentLedgerLink[]> {
    const rows = await this.exec
      .select()
      .from(documentLedgerLinks)
      .orderBy(asc(documentLedgerLinks.docId), asc(documentLedgerLinks.txId));
    return rows.map((r) => ({
      docId: r.docId,
      txId: r.txId,
      relationNote: r.relationNote,
      createdAt: r.createdAt,
    }));
  }

  async listByDocId(docId: string): Promise<DocumentLedgerLink[]> {
    const rows = await this.exec
      .select()
      .from(documentLedgerLinks)
      .where(eq(documentLedgerLinks.docId, docId));
    return rows.map((r) => ({
      docId: r.docId,
      txId: r.txId,
      relationNote: r.relationNote,
      createdAt: r.createdAt,
    }));
  }

  async listByTxId(txId: string): Promise<DocumentLedgerLink[]> {
    const rows = await this.exec
      .select()
      .from(documentLedgerLinks)
      .where(eq(documentLedgerLinks.txId, txId));
    return rows.map((r) => ({
      docId: r.docId,
      txId: r.txId,
      relationNote: r.relationNote,
      createdAt: r.createdAt,
    }));
  }

  async upsert(link: DocumentLedgerLink): Promise<void> {
    await this.exec
      .insert(documentLedgerLinks)
      .values({
        docId: link.docId,
        txId: link.txId,
        relationNote: link.relationNote,
        createdAt: link.createdAt,
      })
      .onConflictDoUpdate({
        target: [documentLedgerLinks.docId, documentLedgerLinks.txId],
        set: {
          relationNote: link.relationNote,
          createdAt: link.createdAt,
        },
      });
  }

  async remove(docId: string, txId: string): Promise<void> {
    await this.exec
      .delete(documentLedgerLinks)
      .where(
        and(
          eq(documentLedgerLinks.docId, docId),
          eq(documentLedgerLinks.txId, txId),
        ),
      );
  }
}

class SqliteSyncMetadataRepository implements SyncMetadataRepository {
  constructor(private readonly exec: QueryExecutor) {}

  async get(key: string): Promise<SyncMetadata | null> {
    const rows = await this.exec
      .select()
      .from(syncMetadata)
      .where(eq(syncMetadata.syncKey, key));
    const r = rows[0];
    if (!r) return null;
    return {
      syncKey: r.syncKey,
      valueJson: r.valueJson,
      updatedAt: r.updatedAt,
    };
  }

  async set(key: string, valueJson: string): Promise<void> {
    const now = new Date().toISOString();
    await this.exec
      .insert(syncMetadata)
      .values({ syncKey: key, valueJson, updatedAt: now })
      .onConflictDoUpdate({
        target: syncMetadata.syncKey,
        set: { valueJson, updatedAt: now },
      });
  }
}

class SqliteCounterpartOrgRepository implements CounterpartOrgRepository {
  constructor(private readonly exec: QueryExecutor) {}

  private mapRevision(r: typeof counterpartOrgRevisions.$inferSelect): CounterpartOrgRevision {
    return {
      revisionId: r.revisionId,
      orgCode: r.orgCode,
      orgName: r.orgName,
      versionLabel: r.versionLabel,
      effectiveFrom: r.effectiveFrom,
      effectiveTo: r.effectiveTo ?? null,
      status: r.status as CounterpartOrgRevisionStatus,
      regulationRef: r.regulationRef,
      changeSummary: r.changeSummary,
      snapshotHash: r.snapshotHash,
      createdAt: r.createdAt,
    };
  }

  private mapUnit(r: typeof counterpartOrgUnits.$inferSelect): CounterpartOrgUnit {
    return {
      revisionId: r.revisionId,
      unitKey: r.unitKey,
      parentKey: r.parentKey ?? null,
      nodeKind: r.nodeKind as CounterpartOrgNodeKind,
      recipientRole: r.recipientRole as CounterpartOrgRecipientRole,
      groupLabel: r.groupLabel,
      orgName: r.orgName,
      headTitle: r.headTitle,
      shortLabel: r.shortLabel,
      shortNote: r.shortNote,
      dutiesKeywords: r.dutiesKeywords,
      address: r.address,
      isUnionCore: Boolean(r.isUnionCore),
      sortOrder: r.sortOrder,
    };
  }

  private mapTransition(r: typeof counterpartOrgTransitions.$inferSelect): CounterpartOrgTransition {
    return {
      transitionId: r.transitionId,
      orgCode: r.orgCode,
      fromRevisionId: r.fromRevisionId,
      fromUnitKey: r.fromUnitKey,
      toRevisionId: r.toRevisionId,
      toUnitKey: r.toUnitKey,
      transitionType: r.transitionType as CounterpartOrgTransitionType,
      note: r.note,
      createdAt: r.createdAt,
    };
  }

  async listRevisions(orgCode?: string): Promise<CounterpartOrgRevision[]> {
    const query = orgCode
      ? this.exec
          .select()
          .from(counterpartOrgRevisions)
          .where(eq(counterpartOrgRevisions.orgCode, orgCode.trim().toUpperCase()))
      : this.exec.select().from(counterpartOrgRevisions);
    const rows = await query.orderBy(
      desc(counterpartOrgRevisions.effectiveFrom),
      desc(counterpartOrgRevisions.revisionId),
    );
    return rows.map((r) => this.mapRevision(r));
  }

  async findRevisionById(revisionId: string): Promise<CounterpartOrgRevision | null> {
    const rows = await this.exec
      .select()
      .from(counterpartOrgRevisions)
      .where(eq(counterpartOrgRevisions.revisionId, revisionId));
    return rows[0] ? this.mapRevision(rows[0]) : null;
  }

  async findActiveRevision(orgCode: string): Promise<CounterpartOrgRevision | null> {
    const rows = await this.exec
      .select()
      .from(counterpartOrgRevisions)
      .where(
        and(
          eq(counterpartOrgRevisions.orgCode, orgCode.trim().toUpperCase()),
          eq(counterpartOrgRevisions.status, 'active'),
        ),
      );
    return rows[0] ? this.mapRevision(rows[0]) : null;
  }

  async listUnits(revisionId: string): Promise<CounterpartOrgUnit[]> {
    const rows = await this.exec
      .select()
      .from(counterpartOrgUnits)
      .where(eq(counterpartOrgUnits.revisionId, revisionId))
      .orderBy(asc(counterpartOrgUnits.sortOrder), asc(counterpartOrgUnits.unitKey));
    return rows.map((r) => this.mapUnit(r));
  }

  async saveRevisionWithUnits(
    revision: CounterpartOrgRevision,
    units: CounterpartOrgUnit[],
  ): Promise<void> {
    await this.exec
      .insert(counterpartOrgRevisions)
      .values({
        revisionId: revision.revisionId,
        orgCode: revision.orgCode.trim().toUpperCase(),
        orgName: revision.orgName,
        versionLabel: revision.versionLabel,
        effectiveFrom: revision.effectiveFrom,
        effectiveTo: revision.effectiveTo,
        status: revision.status,
        regulationRef: revision.regulationRef,
        changeSummary: revision.changeSummary,
        snapshotHash: revision.snapshotHash,
        createdAt: revision.createdAt,
      })
      .onConflictDoUpdate({
        target: counterpartOrgRevisions.revisionId,
        set: {
          orgCode: revision.orgCode.trim().toUpperCase(),
          orgName: revision.orgName,
          versionLabel: revision.versionLabel,
          effectiveFrom: revision.effectiveFrom,
          effectiveTo: revision.effectiveTo,
          status: revision.status,
          regulationRef: revision.regulationRef,
          changeSummary: revision.changeSummary,
          snapshotHash: revision.snapshotHash,
        },
      });

    await this.exec
      .delete(counterpartOrgUnits)
      .where(eq(counterpartOrgUnits.revisionId, revision.revisionId));

    if (units.length > 0) {
      await this.exec.insert(counterpartOrgUnits).values(
        units.map((u) => ({
          revisionId: revision.revisionId,
          unitKey: u.unitKey,
          parentKey: u.parentKey ?? null,
          nodeKind: u.nodeKind,
          recipientRole: u.recipientRole,
          groupLabel: u.groupLabel,
          orgName: u.orgName,
          headTitle: u.headTitle,
          shortLabel: u.shortLabel,
          shortNote: u.shortNote,
          dutiesKeywords: u.dutiesKeywords,
          address: u.address,
          isUnionCore: Boolean(u.isUnionCore),
          sortOrder: u.sortOrder,
        })),
      );
    }
  }

  async activateRevision(
    revisionId: string,
    effectiveToForPrev?: string,
  ): Promise<CounterpartOrgRevision> {
    const target = await this.findRevisionById(revisionId);
    if (!target) {
      throw new Error(`활성화할 조직도 개정판을 찾을 수 없습니다: ${revisionId}`);
    }
    const prevEnd = (effectiveToForPrev ?? target.effectiveFrom).trim();

    // Mark current active revision(s) as superseded BEFORE promoting target so uq_counterpart_org_active holds.
    await this.exec
      .update(counterpartOrgRevisions)
      .set({
        status: 'superseded',
        effectiveTo: sql`COALESCE(${counterpartOrgRevisions.effectiveTo}, ${prevEnd})`,
      })
      .where(
        and(
          eq(counterpartOrgRevisions.orgCode, target.orgCode),
          eq(counterpartOrgRevisions.status, 'active'),
          sql`${counterpartOrgRevisions.revisionId} <> ${revisionId}`,
        ),
      );

    await this.exec
      .update(counterpartOrgRevisions)
      .set({ status: 'active', effectiveTo: null })
      .where(eq(counterpartOrgRevisions.revisionId, revisionId));

    const updated = await this.findRevisionById(revisionId);
    if (!updated) throw new Error(`활성화 후 개정판을 찾을 수 없습니다: ${revisionId}`);
    return updated;
  }

  async listTransitions(filter?: {
    fromRevisionId?: string;
    toRevisionId?: string;
    orgCode?: string;
  }): Promise<CounterpartOrgTransition[]> {
    const conds: SQL[] = [];
    if (filter?.orgCode) {
      conds.push(eq(counterpartOrgTransitions.orgCode, filter.orgCode.trim().toUpperCase()));
    }
    if (filter?.fromRevisionId) {
      conds.push(eq(counterpartOrgTransitions.fromRevisionId, filter.fromRevisionId));
    }
    if (filter?.toRevisionId) {
      conds.push(eq(counterpartOrgTransitions.toRevisionId, filter.toRevisionId));
    }
    const base = this.exec.select().from(counterpartOrgTransitions);
    const rows =
      conds.length > 0
        ? await base.where(and(...conds)).orderBy(asc(counterpartOrgTransitions.transitionId))
        : await base.orderBy(asc(counterpartOrgTransitions.transitionId));
    return rows.map((r) => this.mapTransition(r));
  }

  async upsertTransition(item: CounterpartOrgTransition): Promise<void> {
    await this.exec
      .insert(counterpartOrgTransitions)
      .values({
        transitionId: item.transitionId,
        orgCode: item.orgCode.trim().toUpperCase(),
        fromRevisionId: item.fromRevisionId,
        fromUnitKey: item.fromUnitKey,
        toRevisionId: item.toRevisionId,
        toUnitKey: item.toUnitKey,
        transitionType: item.transitionType,
        note: item.note,
        createdAt: item.createdAt,
      })
      .onConflictDoUpdate({
        target: counterpartOrgTransitions.transitionId,
        set: {
          transitionType: item.transitionType,
          note: item.note,
        },
      });
  }
}

export class SqliteUnionRepositories implements UnionRepositories {
  readonly units: UnitsRepository;
  readonly accounts: AccountsRepository;
  readonly people: PeopleRepository;
  readonly organs: OrgansRepository;
  readonly counterpartOrg: CounterpartOrgRepository;
  readonly privacy: PrivacyRepository;
  readonly ledger: LedgerRepository;
  readonly links: DocumentLinksRepository;
  readonly syncMeta: SyncMetadataRepository;

  constructor(
    private readonly db: SqliteOrmDb,
    exec?: QueryExecutor,
  ) {
    const target = exec ?? db;
    this.units = new SqliteUnitsRepository(target);
    this.accounts = new SqliteAccountsRepository(target);
    this.organs = new SqliteOrgansRepository(target);
    this.counterpartOrg = new SqliteCounterpartOrgRepository(target);
    this.privacy = new SqlitePrivacyRepository(target);
    this.people = new SqlitePeopleRepository(target, this.privacy, this.organs);
    this.ledger = new SqliteLedgerRepository(target);
    this.links = new SqliteDocumentLinksRepository(target);
    this.syncMeta = new SqliteSyncMetadataRepository(target);
  }

  async transaction<T>(fn: (repos: UnionRepositories) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      const scoped = new SqliteUnionRepositories(this.db, tx);
      return fn(scoped);
    });
  }
}
