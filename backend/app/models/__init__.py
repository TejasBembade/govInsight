from datetime import datetime, timezone
from sqlalchemy import Boolean, Column, DateTime, Float, ForeignKey, Integer, JSON, Numeric, String, Text, UniqueConstraint
from ..database import Base


def now():
    return datetime.now(timezone.utc)


class Scheme(Base):
    __tablename__ = 'schemes'
    id = Column(Integer, primary_key=True)
    name = Column(String(200), unique=True, nullable=False)
    category = Column(String(100), nullable=False, default='Other')
    description = Column(Text, default='')


class Location(Base):
    __tablename__ = 'locations'
    __table_args__ = (UniqueConstraint('state', 'district'),)
    id = Column(Integer, primary_key=True)
    state = Column(String(100), nullable=False)
    district = Column(String(100), nullable=False, default='')


class Submission(Base):
    __tablename__ = 'dataset_submissions'
    id = Column(String(40), primary_key=True)
    tracking_token = Column(String(100), nullable=False)
    filename = Column(String(255), nullable=False)
    file_path = Column(Text, nullable=False)
    file_hash = Column(String(64), nullable=False, index=True)
    source_url = Column(Text, default='')
    description = Column(Text, default='')
    is_demo = Column(Boolean, nullable=False, default=False)
    status = Column(String(30), nullable=False, default='Uploaded')
    sheet = Column(String(255), default='')
    profile_json = Column(JSON, default=dict)
    identification_json = Column(JSON, default=dict)
    mappings_json = Column(JSON, default=list)
    report_json = Column(JSON, default=dict)
    scheme_id = Column(Integer, ForeignKey('schemes.id'), nullable=True)
    rejection_reason = Column(Text, default='')
    created_at = Column(DateTime(timezone=True), default=now)


class Dataset(Base):
    __tablename__ = 'datasets'
    __table_args__ = (UniqueConstraint('file_hash', 'is_demo'),)
    id = Column(Integer, primary_key=True)
    submission_id = Column(String(40), ForeignKey('dataset_submissions.id'), unique=True)
    scheme_id = Column(Integer, ForeignKey('schemes.id'), nullable=False)
    name = Column(String(255), nullable=False)
    source_url = Column(Text, default='')
    is_demo = Column(Boolean, nullable=False, default=False)
    active = Column(Boolean, nullable=False, default=True)
    file_hash = Column(String(64), nullable=False)
    created_at = Column(DateTime(timezone=True), default=now)


class FinancialRecord(Base):
    __tablename__ = 'financial_records'
    __table_args__ = (UniqueConstraint('dataset_id', 'row_hash'),)
    id = Column(Integer, primary_key=True)
    dataset_id = Column(Integer, ForeignKey('datasets.id'), nullable=False, index=True)
    scheme_id = Column(Integer, ForeignKey('schemes.id'), nullable=False, index=True)
    location_id = Column(Integer, ForeignKey('locations.id'), nullable=False, index=True)
    year = Column(String(40), nullable=False, index=True)
    allocation = Column(Numeric(24, 2), nullable=True)
    sanctioned = Column(Numeric(24, 2), nullable=True)
    released = Column(Numeric(24, 2), nullable=True)
    expenditure = Column(Numeric(24, 2), nullable=True)
    beneficiaries = Column(Numeric(24, 2), nullable=True)
    original_row = Column(Integer, nullable=True)
    row_hash = Column(String(64), nullable=False)


class MetricDefinition(Base):
    __tablename__ = 'metric_definitions'
    __table_args__ = (UniqueConstraint('name', 'unit', 'aggregation'),)
    id = Column(Integer, primary_key=True)
    name = Column(String(150), nullable=False)
    unit = Column(String(40), nullable=False)
    aggregation = Column(String(20), nullable=False, default='sum')


class SchemeMetric(Base):
    __tablename__ = 'scheme_metrics'
    __table_args__ = (UniqueConstraint('record_id', 'metric_definition_id'),)
    id = Column(Integer, primary_key=True)
    record_id = Column(Integer, ForeignKey('financial_records.id'), nullable=False, index=True)
    metric_definition_id = Column(Integer, ForeignKey('metric_definitions.id'), nullable=False)
    value = Column(Float, nullable=False)


class MappingTemplate(Base):
    __tablename__ = 'mapping_templates'
    id = Column(Integer, primary_key=True)
    schema_hash = Column(String(64), unique=True, nullable=False)
    mappings_json = Column(JSON, nullable=False)


class Document(Base):
    __tablename__ = 'documents'
    id = Column(Integer, primary_key=True)
    name = Column(String(255), nullable=False)
    file_path = Column(Text, nullable=False)
    source_url = Column(Text, default='')
    is_demo = Column(Boolean, nullable=False, default=False)
    chunks_json = Column(JSON, nullable=False)
    pages = Column(Integer, default=1)
    created_at = Column(DateTime(timezone=True), default=now)


class Administrator(Base):
    __tablename__ = 'administrators'
    id = Column(Integer, primary_key=True)
    username = Column(String(100), unique=True, nullable=False)
    password_hash = Column(String(255), nullable=False)
