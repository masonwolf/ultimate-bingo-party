FROM php:8.2-cli

RUN apt-get update && apt-get install -y --no-install-recommends \
        libzip-dev \
        libonig-dev \
        libcurl4-openssl-dev \
        libpng-dev \
        libjpeg62-turbo-dev \
        libwebp-dev \
        unzip \
        git \
    && docker-php-ext-configure gd --with-jpeg --with-webp \
    && docker-php-ext-install pdo_mysql mbstring zip curl gd \
    && pecl install pcov \
    && docker-php-ext-enable pcov \
    && rm -rf /var/lib/apt/lists/*

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

WORKDIR /opt/phpunit
RUN composer require --no-interaction phpunit/phpunit:^10.5

WORKDIR /workspace
ENTRYPOINT ["php", "-d", "pcov.enabled=1", "-d", "pcov.directory=/workspace/backend", "/opt/phpunit/vendor/bin/phpunit"]
