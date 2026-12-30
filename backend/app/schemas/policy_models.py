from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


PolicyFieldType = Literal["text", "integer", "boolean", "enum"]


class PolicyFieldDefinitionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    field_id: str
    prompt: str
    field_type: PolicyFieldType
    constraint_spec: str | None = None
    display_order: int = 0
    active_version_number: int = 1


class PolicyFieldInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    field_id: str = Field(min_length=2, max_length=64)
    prompt: str = Field(min_length=3, max_length=240)
    field_type: PolicyFieldType
    constraint_spec: str | None = Field(default=None, max_length=255)
    display_order: int | None = None
    active_version_number: int | None = None


class PolicyLocalRuleOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    category_id: str
    taluka: str
    department_id: str
    sla_days: int
    require_review: bool


class PolicyLocalRuleInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    category_id: str = Field(min_length=2, max_length=16)
    taluka: str = Field(min_length=2, max_length=80)
    department_id: str = Field(min_length=2, max_length=16)
    sla_days: int = Field(ge=1, le=365)
    require_review: bool = False


class PolicyCategoryUpdateInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    category_id: str = Field(min_length=2, max_length=16)
    category: str | None = Field(default=None, min_length=2, max_length=120)
    subcategory: str | None = Field(default=None, min_length=2, max_length=160)
    responsible_department_id: str = Field(min_length=2, max_length=16)
    sla_days: int = Field(ge=1, le=365)
    sensitive: bool | None = None
    identity_hiding: bool | None = None
    default_priority: str | None = None
    auto_resolution_allowed: bool | None = None
    policy_note: str | None = None
    required_fields: list[str] = Field(default_factory=list)
    evidence_mode: Literal["before_after", "officer_note", "standard"] | None = None
    escalation_hours: str | None = Field(default=None, max_length=32)


class PolicyCategorySchemaOut(BaseModel):
    category_id: str
    category: str
    subcategory: str
    responsible_department_id: str
    responsible_department: str
    default_assignee: str
    sla_days: int
    sensitive: bool
    identity_hiding: bool
    default_priority: str
    auto_resolution_allowed: bool
    policy_note: str
    required_fields: list[str] = Field(default_factory=list)
    evidence_mode: str | None = None
    escalation_hours: str | None = None


class PolicyDepartmentOut(BaseModel):
    department_id: str
    department_name: str
    service_scope: str
    jurisdiction_type: str
    jurisdiction_mapping: str
    contact_channel: str
    mock_webhook_id: str


class ActivePolicySchemaOut(BaseModel):
    version_number: int
    version_label: str
    description: str
    activated_at: datetime | None = None
    departments: list[PolicyDepartmentOut] = Field(default_factory=list)
    categories: list[PolicyCategorySchemaOut] = Field(default_factory=list)
    fields: list[PolicyFieldDefinitionOut] = Field(default_factory=list)
    local_rules: list[PolicyLocalRuleOut] = Field(default_factory=list)


class PolicyVersionOut(BaseModel):
    version_id: str
    version_number: int
    version_label: str
    description: str
    source_type: str
    status: str
    is_active: bool
    snapshot_hash: str
    re_evaluated_count: int
    activated_by: str
    activated_at: datetime | None = None
    created_at: datetime
    categories_count: int = 0
    departments_count: int = 0
    fields_count: int = 0
    local_rules_count: int = 0


class PolicyActivationResultOut(BaseModel):
    activated: bool
    idempotent_replay: bool = False
    version: PolicyVersionOut
    re_evaluated_count: int = 0
    updated_grievance_refs: list[str] = Field(default_factory=list)
    message: str


class DatasetActivateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version_name: Literal["V2", "V3", "V4"]
    invalid_scenario: str | None = Field(default=None, max_length=120)
    description: str | None = Field(default=None, max_length=500)


class CsvBundleActivateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version_label: str = Field(min_length=2, max_length=64)
    description: str = Field(min_length=3, max_length=500)
    department_directory_csv: str = Field(min_length=10)
    category_master_csv: str = Field(min_length=10)
    fields_csv: str = Field(min_length=5)
    local_rules_csv: str = Field(min_length=5)


class ManualPolicyUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version_label: str | None = Field(default=None, max_length=64)
    description: str = Field(min_length=3, max_length=500)
    expected_base_version: int | None = Field(default=None, ge=1)
    category_updates: list[PolicyCategoryUpdateInput] = Field(default_factory=list)
    field_updates: list[PolicyFieldInput] = Field(default_factory=list)
    local_rule_updates: list[PolicyLocalRuleInput] | None = None


class SuppliedDatasetOptionOut(BaseModel):
    version_name: str
    departments_count: int
    categories_count: int
    fields_count: int
    local_rules_count: int
    has_policy_cases: bool


class AvailableDatasetsOut(BaseModel):
    dataset_root_available: bool
    valid_versions: list[SuppliedDatasetOptionOut] = Field(default_factory=list)
    invalid_v3_scenarios: list[str] = Field(default_factory=list)


class SupplementMissingInfoRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    answers: dict[str, Any] = Field(default_factory=dict)


class PolicyCaseCheckRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version_name: Literal["V2", "V3", "V4"]
    limit: int = Field(default=25, ge=1, le=500)
    reference_date: str = Field(default="2026-12-29", pattern=r"^\d{4}-\d{2}-\d{2}$")


class PolicyCaseSampleOut(BaseModel):
    test_id: str
    state: str
    category_id: str
    taluka: str
    effective_department_id: str | None
    effective_sla_days: int | None
    due_date: str | None
    human_review_required: bool
    identity_hiding: bool
    missing_or_invalid_fields: list[str]
    evidence_mode: str | None
    escalation_hours: str | None


class PolicyCaseCheckOut(BaseModel):
    version_name: str
    active_version_label: str
    evaluated_count: int
    samples: list[PolicyCaseSampleOut] = Field(default_factory=list)
