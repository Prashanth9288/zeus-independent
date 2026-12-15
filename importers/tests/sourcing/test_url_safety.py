"""A-1.2: only public https addresses are ever fetched (PRD PIPE-2, rule R11)."""

import pytest

from zi_importers.common.url_safety import UnsafeUrl, check_addresses, check_url


def test_accepts_a_public_https_address():
    for url in (
        "https://www.brand-one.com/watches?page=2",
        "https://brand-one.com",
        "https://shop.brand-one.co.uk/a/b",
        "https://www.brand-one.com:443/x",
        "https://xn--brnd-qoa.com/",
    ):
        assert check_url(url) == url


def test_refuses_anything_but_https():
    for url in (
        "http://www.brand-one.com/",
        "ftp://brand-one.com/file",
        "file:///C:/Windows/win.ini",
        "data:text/html,hello",
        "javascript:alert(1)",
        "//brand-one.com/x",
        "www.brand-one.com/x",
    ):
        with pytest.raises(UnsafeUrl):
            check_url(url)


def test_refuses_ip_numbers_in_every_spelling():
    for url in (
        "https://127.0.0.1/",
        "https://10.1.2.3/",
        "https://8.8.8.8/",
        "https://[::1]/",
        "https://[2606:4700::1111]/",
        "https://2130706433/",
        "https://0x7f000001/",
        "https://0x7f.0.0.1/",
        "https://127.1/",
    ):
        with pytest.raises(UnsafeUrl):
            check_url(url)


def test_refuses_local_and_internal_names():
    for url in (
        "https://localhost/",
        "https://api.localhost/",
        "https://printer.local/",
        "https://db.internal/",
        "https://router.lan/",
        "https://nas.home.arpa/",
        "https://intranet/",
        "https://site.test/",
        "https://site.example/",
        "https://x.invalid/",
        "https://hidden.onion/",
    ):
        with pytest.raises(UnsafeUrl):
            check_url(url)


def test_refuses_credentials_odd_ports_and_tricky_characters():
    for url in (
        "https://user:pass@brand-one.com/",
        "https://brand-one.com@evil-site.com/",
        "https://brand-one.com:8443/",
        "https://brand-one.com:0/",
        "https://brand-one.com:99999/",
        "https://brand-one.com\\@evil-site.com/",
        "https://brand one.com/",
        "https://brand-one.com/\npath",
        "https://brand-one.com./",
        "https://bränd.com/",
        "https://-brand.com/",
        None,
        b"https://brand-one.com/",
    ):
        with pytest.raises(UnsafeUrl):
            check_url(url)


def test_every_resolved_address_must_be_public():
    check_addresses("www.brand-one.com", ["93.184.215.14", "2606:2800:21f:cb07:6820:80da:af6b:8b2c"])
    for addresses in (
        ["10.0.0.5"],
        ["93.184.215.14", "127.0.0.1"],
        ["169.254.169.254"],
        ["100.64.0.1"],
        ["192.168.1.1"],
        ["::1"],
        ["fe80::1"],
        ["fd00::1"],
        ["::ffff:127.0.0.1"],
        ["224.0.0.1"],
        ["0.0.0.0"],
        ["not-an-address"],
        [],
    ):
        with pytest.raises(UnsafeUrl):
            check_addresses("www.brand-one.com", addresses)
