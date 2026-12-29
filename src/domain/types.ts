/**
 * Domain types — single source of truth for every entity shared by
 * TYPE A (materials R&D manufacturer) and TYPE B (general SME manufacturer).
 *
 * Units contract (see docs/DATA_DICTIONARY.md):
 *  - Money: integer KRW (원). Unit prices of bulk materials are KRW per kg.
 *  - Material quantities: integer base units — grams (g) for kg-materials, pieces (ea) for ea-materials.
 *  - Product quantities: integer EA.
 *  - Ratios: basis points (bp, 1/100 of a percent). 10000 bp = 100 %.
 *  - Dates: `LocalDate` = 'YYYY-MM-DD' in the tenant timezone (default Asia/Seoul);
 *    timestamps = ISO-8601 UTC strings.
 */

export type TenantType = 'materials_rnd' | 'general_mfg';
export type AppMode = 'DEMO' | 'LIVE';
export type LocalDate = string;
export type ISODateTime = string;

export type Role =
  | 'owner'
  | 'manager'
  | 'sales'
  | 'researcher'
  | 'production'
  | 'quality'
  | 'purchasing'
  | 'customer';

/** Where a record came from. Drives the evidence classifier. */
export type RecordSource = 'demo_seed' | 'demo_action' | 'test' | 'practice' | 'migrated' | 'live';

export interface BaseEntity {
  id: string;
  tenantId: string;
  version: number;
  createdAt: ISODateTime;
  createdBy: string;
  updatedAt: ISODateTime;
  updatedBy: string;
  source: RecordSource;
}

// ---------------------------------------------------------------- master data

export interface Member extends BaseEntity {
  name: string;
  role: Role;
  title: string;
  /** Only for external customer users: the customer account they belong to. */
  customerId: string | null;
  status: 'active' | 'suspended';
  /** Researchers with this flag may approve formulations / review experiments. */
  canApprove: boolean;
}

export interface Customer extends BaseEntity {
  code: string;
  name: string;
  segment: string;
  region: string;
  grade: 'A' | 'B' | 'C';
  contactName: string;
  contactPhone: string;
  paymentTermsDays: number;
  salesRepId: string | null;
  /** Internal memo — never projected to the customer. */
  internalNote: string;
}

export type MaterialCategory =
  | 'polymer'
  | 'plasticizer'
  | 'filler_reinforcing'
  | 'filler_extending'
  | 'filler_thermal'
  | 'crosslinker'
  | 'catalyst'
  | 'adhesion_promoter'
  | 'pigment'
  | 'additive'
  | 'packaging';

export interface Material extends BaseEntity {
  code: string;
  name: string;
  category: MaterialCategory;
  /** 'kg' → stock tracked in grams, price per kg. 'ea' → stock in pieces, price per piece. */
  unit: 'kg' | 'ea';
  /** Current standard purchase price (KRW per kg or per ea). Updated by receipts / price changes. */
  price: number;
  /** Safety stock in base units (g or ea). */
  safetyStock: number;
  leadTimeDays: number;
  /** Minimum purchase / pack size in base units. */
  orderMultiple: number;
  supplier: string;
  approvedForFormulation: boolean;
  /** Materials in the same group are candidate substitutes (rule-based; requires testing). */
  substitutionGroup: string | null;
  /** Tags used by constraint rules, e.g. 'tin', 'oxime', 'voc'. */
  tags: string[];
  shelfLifeDays: number | null;
  /** Supplier datasheet values (reference only — not product performance). */
  datasheet: Record<string, string>;
}

export interface PriceChange extends BaseEntity {
  materialId: string;
  previousPrice: number;
  newPrice: number;
  effectiveDate: LocalDate;
  reason: string;
}

export type PropertyKey =
  | 'tackFreeMin'
  | 'tensileMPa'
  | 'elongationPct'
  | 'hardnessShoreA'
  | 'viscosityPas'
  | 'heatResistC'
  | 'thermalCondW'
  | 'adhesionMPa';

export interface PropertyRange {
  min?: number;
  max?: number;
}

export interface Product extends BaseEntity {
  code: string;
  name: string;
  category: string;
  applications: string[];
  packageLabel: string;
  fillWeightG: number;
  listPrice: number;
  minOrderQty: number;
  /** Currently approved formulation used for production. */
  formulationId: string | null;
  /** Packaging bill of materials per EA. */
  packaging: { materialId: string; qtyPerUnit: number }[];
  /** Published specification (only values backed by approved test results). */
  spec: Partial<Record<PropertyKey, PropertyRange & { typical?: number }>>;
  isPublic: boolean;
  status: 'active' | 'development' | 'discontinued';
  description: string;
  features: string[];
  shelfLifeMonths: number;
  color: string;
}

export type FormulationStatus = 'draft' | 'testing' | 'approved' | 'rejected' | 'retired';

export interface FormulationLine {
  materialId: string;
  /** Weight fraction in basis points. All lines must sum to 10000. */
  bp: number;
}

export interface Formulation extends BaseEntity {
  code: string;
  name: string;
  productId: string | null;
  projectId: string | null;
  basedOnId: string | null;
  revision: number;
  status: FormulationStatus;
  lines: FormulationLine[];
  /** Process loss in basis points (e.g. 150 = 1.5 % mixing/filling loss). */
  processLossBp: number;
  note: string;
  /** Change description vs. basedOn (human readable). */
  changeSummary: string;
  approvedBy: string | null;
  approvedAt: ISODateTime | null;
  rejectedReason: string | null;
}

// ---------------------------------------------------------------- R&D (TYPE A)

export type RndStatus = 'intake' | 'design' | 'testing' | 'approved' | 'transferred' | 'dropped';

export interface RndProject extends BaseEntity {
  code: string;
  title: string;
  customerId: string | null;
  requestId: string | null;
  application: string;
  targets: Partial<Record<PropertyKey, PropertyRange>>;
  targetCostPerKg: number | null;
  excludedTags: string[];
  baseFormulationId: string | null;
  leadResearcherId: string | null;
  status: RndStatus;
  dueDate: LocalDate | null;
  transferredProductId: string | null;
  note: string;
}

export type ExperimentStatus = 'planned' | 'result_entered' | 'reviewed' | 'cancelled';

export interface Experiment extends BaseEntity {
  code: string;
  projectId: string | null;
  formulationId: string;
  /** If this is a retest, the experiment it repeats. */
  retestOf: string | null;
  attempt: number;
  purpose: string;
  conditions: { cureTempC: number; humidityPct: number; cureDays: number };
  propertiesToMeasure: PropertyKey[];
  measured: Partial<Record<PropertyKey, number>>;
  status: ExperimentStatus;
  outcome: 'pass' | 'fail' | null;
  enteredBy: string | null;
  enteredAt: ISODateTime | null;
  reviewedBy: string | null;
  reviewedAt: ISODateTime | null;
  reviewNote: string;
  plannedDate: LocalDate;
  costKrw: number;
}

// ---------------------------------------------------------------- customer requests / sales

export type RequestType = 'quote' | 'sample' | 'inquiry' | 'development' | 'reorder';
export type RequestStatus =
  | 'submitted'
  | 'received'
  | 'in_progress'
  | 'answered'
  | 'closed'
  | 'rejected'
  | 'cancelled';

export interface RequestLine {
  productId: string;
  qty: number;
}

export interface CustomerRequest extends BaseEntity {
  code: string;
  type: RequestType;
  customerId: string;
  requesterName: string;
  title: string;
  message: string;
  lines: RequestLine[];
  requestedDueDate: LocalDate | null;
  /** Development request specifics (TYPE A). */
  requirement: {
    application: string;
    targets: Partial<Record<PropertyKey, PropertyRange>>;
    targetPricePerKg: number | null;
    annualVolumeKg: number | null;
    excludedTags: string[];
  } | null;
  status: RequestStatus;
  assigneeId: string | null;
  dueBy: ISODateTime | null;
  /** Customer-visible answer text. */
  answer: string;
  linkedQuoteId: string | null;
  linkedProjectId: string | null;
  linkedOrderId: string | null;
  linkedSampleId: string | null;
  rejectReason: string | null;
  attachments: FileRef[];
  receivedAt: ISODateTime | null;
  answeredAt: ISODateTime | null;
}

export interface FileRef {
  fileId: string;
  name: string;
  size: number;
  mime: string;
  /** B-02: content hash — set when the file's bytes are stored (older demo records kept only the name). */
  sha256?: string;
  kind?: 'drawing' | 'spec' | 'photo' | 'other';
  uploadedAt?: ISODateTime;
  /** 'customer' or 'staff' — who attached it (no staff name to the customer). */
  uploadedBy?: 'customer' | 'staff';
  /** B-02 review: a staff file reaches the customer only when shared (customer files are always shared). */
  shared?: boolean;
  /** set on restore: the backup had no file contents, only this record */
  contentMissing?: boolean;
}

export type QuoteStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'sent'
  | 'accepted'
  | 'declined'
  | 'expired'
  | 'superseded'
  | 'cancelled';

export interface QuoteLine {
  productId: string;
  qty: number;
  unitPrice: number;
  /** Snapshot of the cost analysis at approval — kept for expected-vs-actual comparison. */
  unitCostSnapshot: number;
  costDetailSnapshot: CostDetail | null;
  formulationIdSnapshot: string | null;
}

/** Per-EA cost components frozen at quote approval (KRW). */
export interface CostDetail {
  material: number;
  packaging: number;
  conversion: number;
  scrap: number;
}

export interface Quote extends BaseEntity {
  code: string;
  requestId: string | null;
  customerId: string;
  revision: number;
  previousQuoteId: string | null;
  lines: QuoteLine[];
  promisedDate: LocalDate | null;
  validUntil: LocalDate;
  status: QuoteStatus;
  /** Margin threshold that triggered owner approval (bp) — for audit. */
  approvalReason: string | null;
  approvedBy: string | null;
  approvedAt: ISODateTime | null;
  sentAt: ISODateTime | null;
  decidedAt: ISODateTime | null;
  declineReason: string | null;
  rejectNote: string | null;
  customerNote: string;
  internalNote: string;
  /** Who submitted it for approval (an approver may not approve their own low-margin quote). */
  submittedBy?: string | null;
}

export type OrderStatus =
  | 'placed'
  | 'confirmed'
  | 'in_production'
  | 'ready_to_ship'
  | 'partially_shipped'
  | 'shipped'
  | 'delivered'
  | 'closed'
  | 'cancelled';

export interface OrderLine {
  productId: string;
  qty: number;
  unitPrice: number;
  unitCostSnapshot: number;
  costDetailSnapshot: CostDetail | null;
}

export interface Order extends BaseEntity {
  code: string;
  customerId: string;
  quoteId: string | null;
  requestId: string | null;
  lines: OrderLine[];
  promisedDate: LocalDate;
  status: OrderStatus;
  workOrderIds: string[];
  shipmentIds: string[];
  placedAt: ISODateTime;
  confirmedAt: ISODateTime | null;
  shippedAt: ISODateTime | null;
  deliveredAt: ISODateTime | null;
  closedAt: ISODateTime | null;
  cancelReason: string | null;
  isReorder: boolean;
  /** Customer-facing delay notice, computed server-side from the schedule in the customer projection. */
  customerNotice?: { expectedShip: LocalDate | null; lateDays: number } | null;
  /** (B-03) the customer agreed not to receive the rest of a split order — it is closed at what was shipped. */
  remainderClosed?: RemainderClosure | null;
  /** (B-03 claims) a free replacement for a quality claim — its lines are priced 0 on purpose. */
  replacementOf?: string | null;
}

export interface RemainderClosure {
  lines: { productId: string; qty: number }[];
  qty: number;
  reason: string;
  consent: ShipmentConsent;
}

// ---------------------------------------------------------------- production / quality

export type WorkOrderStatus =
  | 'planned'
  | 'released'
  | 'in_progress'
  | 'qc_hold'
  | 'completed'
  | 'cancelled';

export interface WorkOrderAllocation {
  orderId: string;
  qty: number;
}

export interface WorkOrder extends BaseEntity {
  code: string;
  productId: string;
  formulationId: string;
  qty: number;
  allocations: WorkOrderAllocation[];
  lotNo: string;
  status: WorkOrderStatus;
  priority: number;
  plannedStart: LocalDate;
  /** Index into tenant processSteps of the next step to perform. */
  currentStepIndex: number;
  releasedAt: ISODateTime | null;
  completedAt: ISODateTime | null;
  /** Material lots consumed at the issue step (traceability). */
  consumedLots: { materialId: string; lotNo: string; qty: number; unitPrice: number }[];
  goodQty: number;
  scrapQty: number;
  reworkCount: number;
  cancelReason: string | null;
  note: string;
}

export interface StepRecord extends BaseEntity {
  workOrderId: string;
  stepId: string;
  stepName: string;
  /**
   * 3rd red team P2: the step's kind and costs when this was recorded — saving a new process layout later must not
   * restate past costs or drop past defects. Older records without it fall back to the current layout.
   */
  stepKind?: ProcessStepConfig['kind'];
  stepCostPerUnit?: number;
  stepSetupCost?: number;
  inputQty: number;
  goodQty: number;
  defectQty: number;
  defectCause: string | null;
  conditions: Record<string, number>;
  operatorId: string;
  startedAt: ISODateTime;
  finishedAt: ISODateTime;
  isRework: boolean;
  correctedById: string | null;
  isCorrection: boolean;
  note: string;
}

export interface InspectionItem {
  key: PropertyKey | 'appearance' | 'weight';
  label: string;
  min?: number;
  max?: number;
  measured: number | null;
  pass: boolean | null;
}

export type InspectionStatus = 'pending' | 'passed' | 'failed' | 'dispositioned' | 'cancelled';
export type Disposition = 'rework' | 'scrap' | 'concession' | null;

export interface Inspection extends BaseEntity {
  code: string;
  workOrderId: string;
  lotNo: string;
  productId: string;
  items: InspectionItem[];
  sampleQty: number;
  status: InspectionStatus;
  disposition: Disposition;
  dispositionQty: number;
  dispositionReason: string;
  inspectorId: string | null;
  inspectedAt: ISODateTime | null;
  /** A certificate of analysis is issued only for passed lots. */
  coaIssued: boolean;
}

export type ShipmentStatus = 'prepared' | 'shipped' | 'delivered' | 'cancelled';

export interface Shipment extends BaseEntity {
  code: string;
  orderId: string;
  customerId: string;
  lines: { productId: string; qty: number; lotNo: string }[];
  carrier: string;
  trackingNo: string;
  status: ShipmentStatus;
  plannedDate: LocalDate;
  shippedAt: ISODateTime | null;
  deliveredAt: ISODateTime | null;
  receivedConfirmedByCustomer: boolean;
  /** B-03: this shipment covers only part of the order (split delivery) — needs recorded customer consent */
  partial?: boolean;
  /** Who on the customer side agreed to the split, how, and who recorded it. Required when `partial`. */
  consent?: ShipmentConsent | null;
}

export interface ShipmentConsent {
  method: 'phone' | 'email' | 'visit' | 'messenger';
  contact: string;
  note: string;
  /** (split delivery) The date agreed with the customer for the rest; null = still being arranged. */
  restDate?: LocalDate | null;
  recordedBy: string;
  recordedAt: ISODateTime;
}

export type SampleStatus = 'requested' | 'preparing' | 'shipped' | 'feedback_received' | 'cancelled';

import type { SampleAspect } from './sampleFeedback';

export interface Sample extends BaseEntity {
  code: string;
  requestId: string;
  customerId: string;
  productId: string | null;
  formulationId: string | null;
  qty: number;
  status: SampleStatus;
  shippedAt: ISODateTime | null;
  feedback: 'approved' | 'rejected' | null;
  feedbackNote: string;
  /** (B-11) what the customer found lacking, in fixed plain-language choices (src/domain/sampleFeedback.ts). */
  aspects?: SampleAspect[];
  /** Customer projection only: computed on full data (R11) — whether a researcher receives the evaluation, and which choices fit this sample. */
  portalHints?: { toResearch: boolean; aspects: SampleAspect[] };
  feedbackAt?: ISODateTime | null;
  /** Set when staff recorded an evaluation the customer gave by phone/e-mail/visit (not through the portal). */
  feedbackSource?: { method: 'phone' | 'email' | 'visit' | 'messenger'; contact: string; recordedBy: string; recordedAt: ISODateTime } | null;
}

export type PurchaseStatus = 'draft' | 'ordered' | 'received' | 'cancelled';

export interface PurchaseOrder extends BaseEntity {
  code: string;
  materialId: string;
  qty: number;
  unitPrice: number;
  supplier: string;
  status: PurchaseStatus;
  expectedDate: LocalDate;
  recommendationId: string | null;
  orderedAt: ISODateTime | null;
  receivedAt: ISODateTime | null;
  receivedLotNo: string | null;
}

/** Append-only stock ledger. On-hand and reserved quantities are always derived from it. */
export type LedgerKind =
  | 'receipt'
  | 'issue'
  | 'reserve'
  | 'unreserve'
  | 'adjust'
  | 'scrap'
  | 'fg_receipt'
  | 'ship'
  | 'reversal';

// ---------------------------------------------------------------- quality claims & returns (B-03, round 6)

export type ClaimStatus = 'open' | 'investigating' | 'closed' | 'cancelled';
export type ClaimReason = 'cure' | 'adhesion' | 'appearance' | 'quantity' | 'damage' | 'wrong_item' | 'other';
export type ClaimCause = 'process' | 'material' | 'transport' | 'usage' | 'not_found';
export type ClaimRemedy = 'none' | 'replace' | 'credit';

/**
 * A customer's quality complaint about delivered goods of ONE LOT line, and what happened to it:
 * investigation (optionally holding the rest of that LOT), physical return (kept apart until judged),
 * decision (returned goods back to stock or scrapped; free replacement or credit or nothing).
 */
export interface Claim extends BaseEntity {
  code: string;
  customerId: string;
  orderId: string;
  shipmentId: string;
  productId: string;
  lotNo: string;
  qty: number;
  reason: ClaimReason;
  description: string;
  /** staff recorded it for the customer (phone, e-mail, visit, messenger) — who said it and how */
  reportSource: { method: 'phone' | 'email' | 'visit' | 'messenger'; contact: string; recordedBy: string; recordedAt: ISODateTime } | null;
  status: ClaimStatus;
  /** while investigating: the rest of this LOT may not be shipped or promised */
  lotHold: boolean;
  returnedQty: number;
  returnedAt: ISODateTime | null;
  handlerId: string | null;
  startedAt: ISODateTime | null;
  closedAt: ISODateTime | null;
  cause: ClaimCause | null;
  /** internal finding (not shown to the customer) */
  finding: string;
  /** what the customer is told */
  customerMessage: string;
  restockQty: number;
  scrapQty: number;
  remedy: ClaimRemedy | null;
  creditAmount: number;
  replacementOrderId: string | null;
  /** what the LOT hold ended with at close */
  lotAction: 'release' | 'scrap' | null;
  /** cost booked at close (KRW): credit + scrapped returned goods + scrapped held LOT stock */
  cost: { credit: number; returnScrap: number; lotScrap: number; /** where the unit cost came from (D-77) */ basis?: 'lot' | 'standard' | 'none' } | null;
  /** (D-77) affected units the customer did not send back, acknowledged at close (kept / disposed on site) */
  unreturnedQty?: number;
}

export interface LedgerEntry {
  id: string;
  tenantId: string;
  itemType: 'material' | 'product';
  itemId: string;
  lotNo: string;
  kind: LedgerKind;
  onHandDelta: number;
  reservedDelta: number;
  /** Unit price at the time (KRW/kg or KRW/ea for materials; standard cost for products). */
  unitPrice: number;
  refType: string;
  refId: string;
  occurredAt: ISODateTime;
  createdBy: string;
  commandId: string;
  reversalOf: string | null;
  note: string;
  source: RecordSource;
}

// ---------------------------------------------------------------- work management / evidence

export type TaskStatus = 'open' | 'in_progress' | 'done' | 'cancelled';

export interface Task extends BaseEntity {
  title: string;
  kind: string;
  assigneeRole: Role;
  assigneeId: string | null;
  refType: string;
  refId: string;
  dueAt: ISODateTime | null;
  status: TaskStatus;
  completedAt: ISODateTime | null;
}

export type RecommendationStatus = 'exposed' | 'adopted' | 'executed' | 'result_recorded' | 'dismissed' | 'deferred';

export interface Recommendation extends BaseEntity {
  key: string;
  type: string;
  title: string;
  reason: string;
  expectedEffect: string;
  method: 'RULE' | 'OPTIMIZATION' | 'STATISTICAL';
  inputs: Record<string, string | number>;
  role: Role;
  route: string;
  subjectType: string;
  subjectId: string;
  priority: number;
  status: RecommendationStatus;
  exposedAt: ISODateTime;
  adoptedAt: ISODateTime | null;
  executedAt: ISODateTime | null;
  resultAt: ISODateTime | null;
  /** Entity created by adopting the recommendation (e.g. a purchase order). */
  actionRef: { type: string; id: string } | null;
  dismissReason: string | null;
  resultNote: string;
}

export type EvidenceStatus =
  | 'DEMO'
  | 'TEST'
  | 'PRACTICE'
  | 'MIGRATED'
  | 'CANCELLED'
  | 'LIVE_RECORDED'
  | 'LIVE_VERIFIED'
  | 'UNKNOWN';

export interface ProofEvent {
  id: string;
  tenantId: string;
  eventType: string;
  entityType: string;
  entityId: string;
  commandId: string;
  correlationId: string;
  actorId: string;
  actorRole: Role;
  occurredAt: ISODateTime;
  source: RecordSource;
  evidenceStatus: EvidenceStatus;
  entityVersion: number;
  /** Optional structured proof chain fields (trigger → decision → action → result). */
  trigger: string;
  decision: string;
  decisionMethod: 'RULE' | 'OPTIMIZATION' | 'STATISTICAL' | 'HUMAN' | 'NONE';
  why: string;
  humanApproval: string | null;
  result: string;
  kpiKey: string | null;
  kpiValue: number | null;
  recommendationId: string | null;
  verifiedBy: string | null;
  verifiedAt: ISODateTime | null;
  cancelled: boolean;
}

export interface AuditEntry {
  id: string;
  tenantId: string;
  at: ISODateTime;
  actorId: string;
  actorRole: Role;
  commandId: string;
  commandType: string;
  entityType: string;
  entityId: string;
  summary: string;
  before: unknown;
  after: unknown;
}

export interface CommandRecord {
  commandId: string;
  type: string;
  payloadHash: string;
  actorId: string;
  at: ISODateTime;
  result: unknown;
}

export interface ProcessStepConfig {
  id: string;
  name: string;
  kind: 'material_issue' | 'process' | 'inspection' | 'packing' | 'shipping' | 'receiving';
  /** Throughput in EA per working day (used by the scheduler). 0 = not capacity constrained. */
  capacityPerDay: number;
  /** Conversion cost per EA (labour + overhead). */
  costPerUnit: number;
  /** Changeover/setup cost per batch (cleaning, flushing loss, line setup). */
  setupCost: number;
  /** Conditions recorded at this step (for quality variance analysis). */
  conditionKeys: string[];
  enabled: boolean;
}

export interface TenantSettings {
  timezone: string;
  processSteps: ProcessStepConfig[];
  workDays: number[];
  /** Quotes below this margin need owner approval (bp). */
  minMarginBp: number;
  targetMarginBp: number;
  defaultScrapRateBp: number;
  reworkCostPerUnit: number;
  quoteValidityDays: number;
  shippingLeadDays: number;
  agedStockDays: number;
  dormantCustomerDays: number;
  requestSlaHours: number;
  experimentCostKrw: number;
  holdingCostRateBpPerYear: number;
  /** KPI baselines. Improvement rates are shown ONLY when a baseline is LOCKED. */
  baselines: Record<string, KpiBaseline>;
  axOwnerName: string;
}

export interface KpiBaseline {
  status: 'UNKNOWN' | 'LOCKED';
  value: number | null;
  lockedAt: ISODateTime | null;
  sampleSize: number | null;
  method: string;
}

export interface TenantMeta {
  tenantId: string;
  slug: string;
  type: TenantType;
  mode: AppMode;
  companyName: string;
  shortName: string;
  isFictional: boolean;
  seedVersion: string;
  seededAt: ISODateTime | null;
  lastUpdatedAt: ISODateTime;
  revision: number;
  /** (B-23, LIVE only) results the server computed for a role that is not given recipes — see domain/derived.ts */
  derived?: import('./derived').DerivedPlan | null;
}

/** Everything a tenant owns. Collections are keyed by id. */
export interface DataSet {
  meta: TenantMeta;
  settings: TenantSettings;
  members: Record<string, Member>;
  customers: Record<string, Customer>;
  materials: Record<string, Material>;
  priceChanges: Record<string, PriceChange>;
  products: Record<string, Product>;
  formulations: Record<string, Formulation>;
  projects: Record<string, RndProject>;
  experiments: Record<string, Experiment>;
  requests: Record<string, CustomerRequest>;
  quotes: Record<string, Quote>;
  orders: Record<string, Order>;
  workOrders: Record<string, WorkOrder>;
  stepRecords: Record<string, StepRecord>;
  inspections: Record<string, Inspection>;
  shipments: Record<string, Shipment>;
  samples: Record<string, Sample>;
  claims: Record<string, Claim>;
  purchaseOrders: Record<string, PurchaseOrder>;
  tasks: Record<string, Task>;
  recommendations: Record<string, Recommendation>;
  ledger: LedgerEntry[];
  proofEvents: ProofEvent[];
  audit: AuditEntry[];
  commands: Record<string, CommandRecord>;
  counters: Record<string, number>;
}

export type EntityCollection = Exclude<
  keyof DataSet,
  'meta' | 'settings' | 'ledger' | 'proofEvents' | 'audit' | 'commands' | 'counters'
>;

export const ENTITY_COLLECTIONS: EntityCollection[] = [
  'members',
  'customers',
  'materials',
  'priceChanges',
  'products',
  'formulations',
  'projects',
  'experiments',
  'requests',
  'quotes',
  'orders',
  'workOrders',
  'stepRecords',
  'inspections',
  'shipments',
  'samples',
  'claims',
  'purchaseOrders',
  'tasks',
  'recommendations',
];

export interface Actor {
  userId: string;
  role: Role;
  tenantId: string;
  customerId: string | null;
  name: string;
}
