all: test
test:
	cd python && make test
	cd javascript && make test
	cd golang && make test
test-ci:
	cd python && make install test
	cd javascript && make install test
	cd golang && make install test
e2e-ci:
	cd python && make install
	cd javascript && make install
	cd e2e && make test
fmt:
	cd python && make fmt
	cd javascript && make fmt
	cd golang && make fmt
	cd e2e-viewer && make fmt
lint:
	cd python && make lint
	cd golang && make lint
.PHONY: e2e e2e-run e2e-venv e2e-clean e2e-viewer
e2e:
	cd e2e && make run
e2e-run:
	cd e2e && make run
e2e-venv:
	cd e2e && make install
e2e-clean:
	cd e2e && make clean
e2e-viewer:
	cd e2e-viewer && E2E_REPORT_FILE=../e2e/output/report.json make dev
run-vue-demo:
	cd demo/vue && make dev
run-react-demo:
	cd demo/react && make dev
docs-install:
	cd docs && npm install
docs-build:
	cd docs && npm run build
docs-dev:
	cd docs && npm run dev
run-docs:
	cd docs && npm install && npm run dev

generate-errors:
	python3 errors/generate.py

generate-reference:
	python3 reference/generate.py

e2e-errno-parity:
	$(MAKE) -C e2e errno-parity

check-package-metadata:
	@diff -q LICENSE javascript/packages/flyql/LICENSE >/dev/null || { echo "LICENSE drift: javascript/packages/flyql/LICENSE differs from root"; exit 1; }
	@diff -q LICENSE javascript/packages/flyql-vue/LICENSE >/dev/null || { echo "LICENSE drift: javascript/packages/flyql-vue/LICENSE differs from root"; exit 1; }
	@diff -q LICENSE javascript/packages/flyql-react/LICENSE >/dev/null || { echo "LICENSE drift: javascript/packages/flyql-react/LICENSE differs from root"; exit 1; }
	@test -f javascript/packages/flyql/README.md || { echo "missing javascript/packages/flyql/README.md"; exit 1; }
	@test -f javascript/packages/flyql-vue/README.md || { echo "missing javascript/packages/flyql-vue/README.md"; exit 1; }
	@test -f javascript/packages/flyql-react/README.md || { echo "missing javascript/packages/flyql-react/README.md"; exit 1; }
	@diff -q javascript/packages/flyql-vue/src/flyql.css javascript/packages/flyql-react/src/flyql.css >/dev/null || { echo "CSS drift: flyql-react/src/flyql.css differs from flyql-vue/src/flyql.css"; exit 1; }
	@echo "package metadata OK"

.PHONY: generate-errors generate-reference e2e-errno-parity check-package-metadata
