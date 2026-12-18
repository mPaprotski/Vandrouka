#!/usr/bin/env python3
"""Validate OpenAPI, inline examples, and registered versus planned endpoints."""
from pathlib import Path
import re
import argparse
import json
import yaml
from openapi_spec_validator import validate_spec
from openapi_schema_validator import OAS30Validator, oas30_format_checker

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--route-response', type=Path, help='Validate JSON serialized by Go HTTP models')
    parser.add_argument('--recalculate-response', type=Path, help='Validate serialized recalculation result')
    args = parser.parse_args()
    spec = yaml.safe_load((ROOT / 'docs/openapi.yaml').read_text())
    validate_spec(spec)
    path_templates = {}
    for path in spec['paths']:
        template = re.sub(r'\{[^}]+\}', '{}', path)
        if template in path_templates:
            raise ValueError(f'Duplicate path templates: {path_templates[template]} and {path}')
        path_templates[template] = path

    def resolve(value):
        if '$ref' in value:
            target = value['$ref']
            if not target.startswith('#/'):
                raise ValueError('External references are not allowed in this contract')
            result = spec
            for key in target[2:].split('/'):
                result = result[key]
            return result
        return value

    def expand(node, seen=()):
        if isinstance(node, list):
            return [expand(value, seen) for value in node]
        if not isinstance(node, dict):
            return node
        if '$ref' in node:
            target = node['$ref']
            if target in seen:
                raise ValueError('Recursive schema needs a reference-aware validator')
            return expand(resolve(node), seen + (target,))
        return {key: expand(value, seen) for key, value in node.items()}

    def validator(schema):
        return OAS30Validator(expand(schema), format_checker=oas30_format_checker)

    operations = set()
    count = 0
    for path, item in spec['paths'].items():
        for method, operation in item.items():
            if method not in {'get', 'post', 'head', 'put', 'patch', 'delete'}:
                continue
            if operation.get('x-implementation-status', 'implemented') == 'implemented':
                operations.add((method, path))
            bodies = []
            if 'requestBody' in operation:
                bodies.append(resolve(operation['requestBody']))
            bodies.extend(resolve(response) for response in operation['responses'].values())
            for body in bodies:
                for media in body.get('content', {}).values():
                    check = validator(media['schema'])
                    examples = [e['value'] for e in media.get('examples', {}).values()]
                    if 'example' in media:
                        examples.append(media['example'])
                    for example in examples:
                        check.validate(example)
                        count += 1
    registered = set()
    handlers = ROOT / 'backend/internal/http'
    sources = [f for f in handlers.glob('*.go') if not f.name.endswith('_test.go')]
    for file in [*sources, ROOT / 'backend/cmd/api/main.go']:
        code = file.read_text()
        direct = re.findall(r'\br\.(Get|Post|Head|Put|Patch|Delete)\("([^"]+)"', code)
        quest = re.findall(r'\bregister\("([A-Z]+)", "(/v1/[^"]+)"', code)
        for method, path in direct + quest:
            registered.add((method.lower(), path))

    # Both quest photo handlers share a constant path and use MethodFunc.
    photos = (handlers / 'quest_attempts.go').read_text()
    photo_path = re.search(r'const path = "([^"]+)"', photos).group(1)
    for method in re.findall(r'registerQuestEndpoint\(r, h\.authentication, "([A-Z]+)", path,', photos):
        registered.add((method.lower(), photo_path))
    if operations != registered:
        raise ValueError(f'Implemented contract and Go routes differ: {operations ^ registered}')
    for name in ['RouteVariant', 'RouteStop', 'RouteTotals', 'RouteExplanation', 'RouteDiff']:
        if name not in spec['components']['schemas']:
            raise ValueError(f'Missing route schema {name}')

    auth_check = validator(spec['components']['schemas']['AuthCredentials'])
    credentials = {'email': 'walker@example.com', 'password': 'valid password 123'}
    auth_check.validate(credentials)
    for invalid_auth in [dict(credentials, password='short'), dict(credentials, password='a' * 129),
                         dict(credentials, email='invalid'), dict(credentials, access_token='not-accepted')]:
        if not list(auth_check.iter_errors(invalid_auth)):
            raise ValueError('Invalid auth request accepted by contract')

    refresh_check = validator(spec['components']['schemas']['RefreshCredential'])
    refresh_check.validate({'refresh_token': 'b' * 43})
    for invalid_refresh in [{'refresh_token': ''}, {'refresh_token': 'b' * 43, 'user_id': 1}, {}]:
        if not list(refresh_check.iter_errors(invalid_refresh)):
            raise ValueError('Invalid refresh request accepted by contract')

    visit_check = validator(spec['components']['schemas']['ConfirmVisitRequest'])
    visit_request = spec['paths']['/v1/places/{id}/visits']['post']['requestBody']['content']['application/json']['example']
    visit_check.validate(visit_request)
    visit_check.validate(dict(visit_request, captured_at=visit_request['location']['observed_at']))
    for invalid_visit in [dict(visit_request, user_id=1), dict(visit_request, xp_awarded=100),
                          dict(visit_request, photo_id='not-a-uuid'),
                          dict(visit_request, captured_at='not-a-date'),
                          dict(visit_request, location=dict(visit_request['location'], accuracy_m=-1)),
                          dict(visit_request, location=dict(visit_request['location'], lat=91))]:
        if not list(visit_check.iter_errors(invalid_visit)):
            raise ValueError('Invalid visit request accepted by contract')

    # Boundary examples must retain the distinction between null and zero.
    generate = spec['components']['schemas']['GenerateRouteRequest']
    operation = spec['paths']['/v1/routes/generate']['post']
    sample = operation['requestBody']['content']['application/json']['examples']['normal']['value']
    check = validator(generate)
    for budget in [None, 0, 1500]:
        check.validate(dict(sample, ticket_budget_minor=budget))
    omitted = dict(sample)
    omitted.pop('ticket_budget_minor')
    check.validate(omitted)
    invalid = [dict(sample, ticket_budget_minor=-1), dict(sample, budget_minutes=0),
               dict(sample, categories=['parks', 'parks']), dict(sample, pace='running'),
               dict(sample, start_at='2026-10-24T11:00:00'), dict(sample, access_token='not-accepted')]
    for example in invalid:
        if not list(check.iter_errors(example)):
            raise ValueError(f'Invalid request accepted: {example}')
    response_check = validator(spec['components']['schemas']['GenerateRouteResponse'])
    response = operation['responses']['200']['content']['application/json']['examples']['normal']['value']
    empty_variant = dict(response['variants'][0], stops=[])
    if not list(response_check.iter_errors(dict(response, variants=[empty_variant]))):
        raise ValueError('Generate must not return an empty variant')
    recalc = spec['paths']['/v1/routes/recalculate']['post']['requestBody']['content']['application/json']['examples']['normal']['value']
    recalc_check = validator(spec['components']['schemas']['RecalculateRouteRequest'])
    if not list(recalc_check.iter_errors(dict(recalc, base_place_ids=[1, 1]))):
        raise ValueError('Duplicate base stops accepted')
    change = validator(spec['components']['schemas']['RouteChange'])
    for kind in ['add', 'remove']:
        change.validate({'type': kind, 'place_id': 1})
    if not list(change.iter_errors({'type': 'pin', 'place_id': 1})):
        raise ValueError('Unimplemented pin operation accepted')
    if args.route_response is not None:
        response_check.validate(json.loads(args.route_response.read_text()))
        print('Actual Go route response matches OpenAPI')
    if args.recalculate_response is not None:
        validator(spec['components']['schemas']['RecalculateRouteResponse']).validate(json.loads(args.recalculate_response.read_text()))
        print('Actual Go recalculation response matches OpenAPI')
    print(f'OpenAPI valid; {count} examples and request boundaries checked; {len(registered)} implemented endpoints match Go')


if __name__ == '__main__':
    main()
