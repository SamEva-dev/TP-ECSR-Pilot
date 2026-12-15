/** Read-only reference metadata returned by PedagoraPilot.Api, not learner progress. */
export interface DocumentaryGroup {
  code: string;
  labelKey: string;
  color: string;
  textColor: string;
  minCoverage: number;
  maxCoverage: number;
  revisionPriority: number;
  recommendedRevisionPercent: number;
}

export interface DocumentaryFamily {
  code: string;
  labelFr: string;
  labelEn: string;
  sortOrder: number;
}

export interface TopicDocumentaryClassification {
  profileCode: string;
  expectedThemeCount: number;
  group: DocumentaryGroup;
  family: DocumentaryFamily;
}

export interface DocumentaryClassifiedTopic {
  number?: number | null;
  documentaryClassification?: TopicDocumentaryClassification | null;
}

export interface DocumentaryTopicRow extends DocumentaryClassifiedTopic {
  id: string;
  title: string;
  progressLabelKey?: string;
  progressIcon?: string;
}

export interface DocumentaryFilters {
  family: string;
  group: string;
  priority: number | null;
  sort: "number" | "priority";
}
