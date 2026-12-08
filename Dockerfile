# Static site: nginx serves the game files. No build step needed.
FROM nginx:1.27-alpine
COPY index.html /usr/share/nginx/html/
COPY css /usr/share/nginx/html/css
COPY js /usr/share/nginx/html/js
COPY vendor /usr/share/nginx/html/vendor
COPY icons /usr/share/nginx/html/icons
COPY sw.js manifest.webmanifest /usr/share/nginx/html/
# compress text files (three.js is 690 KB raw, about 175 KB gzipped)
RUN printf 'gzip on;\ngzip_comp_level 6;\ngzip_min_length 1024;\ngzip_types text/css application/javascript application/json application/manifest+json;\n' > /etc/nginx/conf.d/gzip.conf
EXPOSE 80
