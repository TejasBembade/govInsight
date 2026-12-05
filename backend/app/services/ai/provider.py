"""Optional Gemini REST adapter. No generated SQL or Python is ever executed."""
import json
import re
import httpx
from ...config import settings


class ProviderUnavailable(Exception):
    pass


def generate(system, context, schema=None):
    if not settings.gemini_api_key:
        raise ProviderUnavailable('Gemini API key is not configured.')
    if not re.fullmatch(r'[a-zA-Z0-9._-]+', settings.gemini_model):
        raise ProviderUnavailable('Invalid Gemini model configuration.')
    body = {'systemInstruction': {'parts': [{'text': system}]},
            'contents': [{'role': 'user', 'parts': [{'text': context[:24000]}]}],
            'generationConfig': {'maxOutputTokens': 4096}}
    if schema:
        body['generationConfig'].update(responseMimeType='application/json', responseSchema=schema)
    try:
        response = httpx.post(f'https://generativelanguage.googleapis.com/v1beta/models/{settings.gemini_model}:generateContent',
                              headers={'x-goog-api-key': settings.gemini_api_key}, json=body, timeout=25)
        response.raise_for_status()
        result = response.json()
        parts = result['candidates'][0]['content']['parts']
        text = ''.join(p.get('text', '') for p in parts).strip()
        if not text:
            raise ValueError('Empty response')
        return json.loads(text) if schema else text
    except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError):
        # Do not expose the request, API key, or provider response in public errors.
        raise ProviderUnavailable('The AI provider is unavailable, timed out, or returned an invalid response.')
