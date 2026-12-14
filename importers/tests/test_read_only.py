"""A-1.1: the write-blocker. Phase 1 makes zero Shopify writes (decision D10), so every GraphQL document the reader
sends must be a read query; anything else is refused before it leaves the computer."""

import pytest

from zi_importers.common.shopify_reader import WriteBlocked, assert_read_only


def test_shorthand_query_is_allowed():
    document = "{ shop { name } }"
    assert assert_read_only(document) == document


def test_named_query_with_variables_comments_strings_and_fragments_is_allowed():
    document = '''
    # This comment says mutation { productDelete } but comments are ignored.
    query Export($first: Int = 50, $filter: Filter = {status: "mutation { x }"}) {
      metaobjects(type: "zi_watch", first: $first, query: "title:'mutation'") {
        nodes {
          ...WatchFields
          field(key: """a block string with mutation { y } and an escaped \\""" inside""") { value }
        }
      }
    }
    fragment WatchFields on Metaobject { id handle }
    '''
    assert assert_read_only(document) == document


def test_mutation_is_blocked():
    with pytest.raises(WriteBlocked):
        assert_read_only('mutation { productDelete(input: {id: "gid://shopify/Product/1"}) { deletedProductId } }')


def test_subscription_is_blocked():
    with pytest.raises(WriteBlocked):
        assert_read_only("subscription Watch { anything }")


def test_mutation_after_a_query_in_the_same_document_is_blocked():
    for document in (
        "query A { shop { name } } mutation B { x }",
        "{ shop { name } }\n# a comment\nmutation{ x }",
        'query A($s: String = "}") { a } mutation { x }',
    ):
        with pytest.raises(WriteBlocked):
            assert_read_only(document)


def test_mutation_behind_whitespace_comments_byte_order_mark_or_commas_is_blocked():
    for document in (
        "   \n\t mutation { x }",
        "# just reading\nmutation { x }",
        "﻿mutation { x }",
        ",,, mutation { x }",
    ):
        with pytest.raises(WriteBlocked):
            assert_read_only(document)


def test_empty_malformed_or_non_text_documents_are_blocked():
    for document in ("", "   ", "# only a comment", "{ a ", "{ a } }", "query", "query A", "} {", '{ a(s: "open) }', None, b"{ a }", 42):
        with pytest.raises(WriteBlocked):
            assert_read_only(document)
