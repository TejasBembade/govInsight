from typing import Optional
from fastapi import APIRouter, Depends
from fastapi.responses import Response
from sqlalchemy import func
from sqlalchemy.orm import Session
from ..database import get_db
from ..models import Dataset, FinancialRecord as R, Location, Scheme
from ..services.analytics.queries import export_csv, overview, scope, source_list

router = APIRouter()


def filters(mode: str = 'demo', scheme_id: Optional[int] = None, state: Optional[str] = None,
            year: Optional[str] = None, category: Optional[str] = None):
    return dict(mode=mode, scheme_id=scheme_id, state=state, year=year, category=category)


@router.get('/schemes')
def schemes(mode: str = 'demo', db: Session = Depends(get_db)):
    query = scope(db, mode)
    result = []
    for scheme in db.query(Scheme).order_by(Scheme.name):
        years = [row[0] for row in query.filter(R.scheme_id == scheme.id).with_entities(R.year).distinct().order_by(R.year.desc()).all()]
        result.append(dict(id=scheme.id, name=scheme.name, category=scheme.category, description=scheme.description, years=years))
    return result


@router.get('/analytics/filters')
def get_filters(mode: str = 'demo', db: Session = Depends(get_db)):
    query = scope(db, mode)
    return dict(schemes=schemes(mode, db),
                states=[r[0] for r in query.with_entities(Location.state).distinct().order_by(Location.state)],
                years=[r[0] for r in query.with_entities(R.year).distinct().order_by(R.year.desc())],
                categories=[r[0] for r in query.with_entities(Scheme.category).distinct().order_by(Scheme.category)])


@router.get('/analytics/overview')
def get_overview(params: dict = Depends(filters), db: Session = Depends(get_db)):
    return overview(db, **params)


@router.get('/sources')
def sources(params: dict = Depends(filters), db: Session = Depends(get_db)):
    return source_list(db, **params)


@router.get('/analytics/export')
def export(params: dict = Depends(filters), db: Session = Depends(get_db)):
    return Response(export_csv(db, **params), media_type='text/csv', headers={'Content-Disposition': 'attachment; filename="govinsight-analytics.csv"'})
