# Disposable compatibility image only; never deploy this historical PostGIS version.
FROM postgres:17-bookworm
ARG POSTGIS_COMMIT=a0c796766cbcd369d871283f559fd97a186464dd
RUN set -eux; apt-get update; apt-get install -y --no-install-recommends \
    ca-certificates git build-essential autoconf automake libtool pkg-config gettext \
    flex bison xsltproc docbook-xsl docbook-xml postgresql-server-dev-17 libgeos-dev libproj-dev libxml2-dev \
    libjson-c-dev libprotobuf-c-dev protobuf-c-compiler; \
    rm -rf /var/lib/apt/lists/*; \
    git init /tmp/postgis; cd /tmp/postgis; \
    git remote add origin https://github.com/postgis/postgis.git; \
    git fetch --depth=1 origin "$POSTGIS_COMMIT"; git checkout --detach FETCH_HEAD; \
    test "$(git rev-parse HEAD)" = "$POSTGIS_COMMIT"; \
    ./autogen.sh; \
    ./configure --with-pgconfig=/usr/lib/postgresql/17/bin/pg_config \
      --without-raster --without-topology --without-address-standardizer --without-sfcgal; \
    grep -Eq '^SUBDIRS .*extensions' GNUmakefile; \
    make -j2; make install; \
    test -s "$(pg_config --sharedir)/extension/postgis.control"; \
    test -s "$(pg_config --sharedir)/extension/postgis--3.3.7.sql"; \
    test -s "$(pg_config --pkglibdir)/postgis-3.so"; \
    rm -rf /tmp/postgis

# Build dependencies require root; the disposable database runtime does not.
USER postgres
